import { keys } from "./contracts.ts";
import { free } from "./quarantine.ts";

type Candidate = {
  storage_key: string; id: string; project_id: string; mime_type: string;
  size_bytes: number; sha256: string; abandoned: number;
};
// Un HEAD por clave, un DELETE colectivo y dos lotes D1, con margen en Workers Free.
const batchSize = 36;

// R2 vence pending/ y multipart a las 48 h. Solo el Worker puede escribir
// projects/, siempre con una clave nueva y sin sobrescribir (promote).
export async function cleanMedia(db: D1Database, bucket: R2Bucket) {
  const [expired, receipts, , candidates] = await db.batch<Candidate>([
    db.prepare(`UPDATE media_uploads SET status='expired',version=version+1,
      updated_at=unixepoch(),lease_until=NULL
      WHERE status IN ('reserved','uploading','verifying','prepared')
        AND expires_at<=unixepoch() AND coalesce(lease_until,0)<=unixepoch()`),
    db.prepare(`DELETE FROM media_uploads WHERE
      (status='committed' AND expires_at<=unixepoch()-604800) OR
      (status IN ('expired','cancelled','failed') AND final_key IS NULL AND created_at<=unixepoch()-172800)`),
    // El bloqueo sobrevive a una interrupción entre R2 y D1. Los triggers
    // impiden volver a asociar o reservar estas claves desde este instante.
    db.prepare(`UPDATE media_gc AS g SET state='deleting',version=version+1
      WHERE storage_key IN (SELECT g.storage_key FROM media_gc g
        WHERE g.state='quarantined' AND g.next_check_at<=unixepoch()
          AND g.asset_id IS NOT NULL AND ${free} ORDER BY g.next_check_at LIMIT ${batchSize})`),
    db.prepare(`SELECT g.storage_key,a.id,a.project_id,a.mime_type,a.size_bytes,a.sha256,0 abandoned,
        g.next_check_at due
      FROM media_gc g JOIN assets a ON a.id=g.asset_id AND a.storage_key=g.storage_key
      WHERE g.state='deleting' AND g.next_check_at<=unixepoch() AND ${free}
      UNION ALL
      SELECT u.final_key,u.id,u.project_id,u.mime_type,u.size_bytes,u.sha256,1,u.created_at+172800
      FROM media_uploads u WHERE u.status IN ('expired','cancelled','failed')
        AND u.created_at<=unixepoch()-172800 AND u.final_key IS NOT NULL AND u.asset_id=u.id
        AND NOT EXISTS(SELECT 1 FROM assets WHERE id=u.id OR storage_key=u.final_key)
      ORDER BY due LIMIT ${batchSize}`),
  ]);

  const originals: string[] = [], abandoned: string[] = [], remove: string[] = [];
  let issues = 0;
  for (const row of candidates.results) {
    const key = row.storage_key;
    let expected;
    try { expected = keys(row.project_id, row.id, row.mime_type).final; }
    catch { issues++; continue; }
    if (key !== expected) { issues++; continue; }
    const object = await bucket.head(key);
    if (object) {
      if (object.customMetadata?.reservation !== row.id || object.customMetadata.profile !== "7d-1" ||
          object.checksums.toJSON().sha256 !== row.sha256 || object.size !== row.size_bytes ||
          object.httpMetadata?.contentType !== row.mime_type) {
        issues++;
        continue;
      }
      remove.push(key);
    }
    (row.abandoned ? abandoned : originals).push(key);
  }
  // R2 confirma el lote antes de olvidar su procedencia. Si falla, el
  // siguiente turno vuelve a verificar incluso las claves ya ausentes.
  if (remove.length) await bucket.delete(remove);
  const claimed = `SELECT storage_key FROM media_gc g WHERE state='deleting'
    AND storage_key IN (SELECT value FROM json_each(?)) AND ${free}`;
  if (originals.length || abandoned.length) {
    await db.batch([
      db.prepare(`DELETE FROM assets WHERE storage_key IN (${claimed})`).bind(JSON.stringify(originals)),
      db.prepare(`DELETE FROM media_gc WHERE storage_key IN (${claimed})`).bind(JSON.stringify(originals)),
      db.prepare(`DELETE FROM media_uploads WHERE status IN ('expired','cancelled','failed')
        AND final_key IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(abandoned)),
    ]);
  }
  return { expired: expired.meta.changes, receipts: receipts.meta.changes, deleted: remove.length, issues };
}
