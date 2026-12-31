import { requireAccess, type Actor } from "../db/access.ts";
import { partBytes, transfer } from "./contracts.ts";
import { advance, cancel } from "./reservations.ts";
import { signPut, type Signing } from "./sign.ts";

export type Store = { bucket: R2Bucket; signing: Signing };
type Pending = {
  id: string; method: "put" | "multipart"; pending_key: string; mime_type: string; size_bytes: number;
  version: number; status: "reserved" | "uploading" | "verifying"; expires_at: number;
  multipart_id: string | null; etag: string | null;
};

// Cada emisión y finalización revalida sesión, propietario, versión y operación completa.
async function pending(db: D1Database, actor: Actor, id: string) {
  const [, result] = await db.batch<Pending>([
    requireAccess(db, actor, false),
    db.prepare(`SELECT u.id,u.method,u.pending_key,u.mime_type,u.size_bytes,u.version,u.status,
      u.expires_at,u.multipart_id,u.etag FROM media_uploads u
      WHERE u.id=? AND u.user_id=? AND u.method IN ('put','multipart')
      AND u.status IN ('reserved','uploading','verifying') AND u.expires_at>unixepoch()
      AND NOT EXISTS (SELECT 1 FROM media_uploads s WHERE s.operation_id=u.operation_id
        AND (s.status IN ('failed','cancelled','expired') OR s.expires_at<=unixepoch()))
      AND ((u.mode<>'edit' AND NOT EXISTS (SELECT 1 FROM projects WHERE id=u.project_id))
        OR (u.mode='edit' AND EXISTS (
          SELECT 1 FROM projects p LEFT JOIN project_revisions d ON d.project_id=p.id AND d.state='draft'
          WHERE p.id=u.project_id AND p.archived_at IS NULL AND p.lock_version=json_extract(u.base,'$.lockVersion')
          AND d.id IS json_extract(u.base,'$.draft.revisionId')
          AND d.edit_version IS json_extract(u.base,'$.draft.editVersion'))))`).bind(id, actor.userId),
  ]);
  const row = result.results[0];
  if (!row) throw new Error("media:conflict");
  return row;
}

async function open(db: D1Database, actor: Actor, bucket: R2Bucket, row: Pending) {
  const created = row.method === "multipart" ? await bucket.createMultipartUpload(row.pending_key,
    { httpMetadata: { contentType: row.mime_type } }) : undefined;
  try {
    await advance(db, actor, row.id, row.version, { status: "uploading", multipartId: created?.uploadId });
  } catch (error) {
    // Una respuesta D1 perdida no demuestra que falló la escritura. Nunca abortar al ganador.
    const stored = await db.prepare("SELECT multipart_id,status FROM media_uploads WHERE id=?")
      .bind(row.id).first<{ multipart_id: string | null; status: string }>();
    if (created && stored?.multipart_id !== created.uploadId) await created.abort();
    if (stored?.status !== "uploading") throw error;
  }
  return pending(db, actor, row.id);
}

export async function authorizeParts(db: D1Database, actor: Actor, store: Store, id: string, numbers: number[]) {
  let row = await pending(db, actor, id);
  const plan = transfer(row.size_bytes);
  if (!numbers.length || numbers.length > 4 || new Set(numbers).size !== numbers.length ||
    numbers.some(n => !Number.isInteger(n) || n < 1 || n > plan.parts)) throw new Error("media:parts");
  // Tras una recarga sin recibos locales, R2 puede haber cerrado ya el multipart.
  if (row.status === "uploading" && numbers.includes(1)) {
    const object = await store.bucket.head(row.pending_key);
    if (object) {
      await record(db, actor, row, object);
      return { received: true, parts: [] };
    }
  }
  if (row.status === "reserved") row = await open(db, actor, store.bucket, row);
  if (row.status === "verifying") return { received: true, parts: [] };
  if (row.status !== "uploading" || (row.method === "multipart" && !row.multipart_id)) {
    throw new Error("media:conflict");
  }
  return { received: false, parts: numbers.map(number => {
    const part = row.multipart_id ? { uploadId: row.multipart_id, number } : undefined;
    const bytes = part ? Math.min(partBytes, row.size_bytes - (number - 1) * partBytes) : row.size_bytes;
    return { number, ...signPut(store.signing, row.pending_key, row.mime_type, bytes, row.expires_at, part) };
  }) };
}

export async function receive(db: D1Database, actor: Actor, bucket: R2Bucket, id: string,
  parts: R2UploadedPart[]) {
  const row = await pending(db, actor, id);
  if (row.status === "reserved") throw new Error("media:conflict");
  const expected = row.method === "multipart" ? transfer(row.size_bytes).parts : 0;
  if (parts.length !== expected || parts.some((p, i) => p.partNumber !== i + 1 ||
    !/^[a-zA-Z0-9._+/=-]{1,256}$/.test(p.etag))) throw new Error("media:parts");
  // HEAD también recupera una finalización de R2 cuya respuesta no llegó a D1.
  let object = await bucket.head(row.pending_key);
  let receipt: R2Object | undefined;
  if (!object && row.multipart_id && row.status === "uploading") {
    try {
      object = await bucket.resumeMultipartUpload(row.pending_key, row.multipart_id).complete(parts);
      receipt = object;
    } catch (error) {
      object = await bucket.head(row.pending_key);
      if (!object) throw error;
    }
  }
  // En R2 real complete() puede omitir el MIME aunque esté almacenado.
  // No inferirlo de la reserva. Leer el objeto persistido fuera del catch
  // de complete(): una lectura fallida no se trata como finalización exitosa.
  if (receipt && !receipt.httpMetadata?.contentType) object = await bucket.head(row.pending_key);
  if (!object) throw new Error("media:missing");
  return record(db, actor, row, object, receipt);
}

async function record(db: D1Database, actor: Actor, row: Pending, object: R2Object, receipt?: R2Object) {
  const id = row.id;
  const reason = [
    (object.size !== row.size_bytes || (receipt && receipt.size !== object.size)) && "size",
    !object.httpMetadata?.contentType ? "no_mime" : object.httpMetadata.contentType !== row.mime_type && "mime",
    (!object.etag || (row.etag && row.etag !== object.etag) || (receipt?.etag && receipt.etag !== object.etag)) && "etag",
    (object.key !== row.pending_key || (receipt && receipt.key !== object.key) ||
      (receipt?.version && receipt.version !== object.version)) && "identity",
  ].filter(Boolean).join("+");
  if (reason) {
    await advance(db, actor, id, row.version, { status: "failed", reason });
    throw new Error("media:mismatch");
  }
  if (row.status === "uploading") {
    await advance(db, actor, id, row.version, { status: "verifying", etag: object.etag });
  }
  // El ETag identifica al provisional. Solo 7D podrá confirmar digest y formato.
  return { received: true };
}

type Abandoned = { pending_key: string; multipart_id: string };
async function abortUploads(bucket: R2Bucket, uploads: Abandoned[]) {
  for (const row of uploads) {
    await bucket.resumeMultipartUpload(row.pending_key, row.multipart_id).abort();
  }
}

export async function cancelTransfers(db: D1Database, actor: Actor, bucket: R2Bucket, operation: string) {
  await cancel(db, actor, operation);
  const uploads = await db.prepare(`SELECT pending_key,multipart_id FROM media_uploads
    WHERE operation_id=? AND user_id=? AND status='cancelled' AND multipart_id IS NOT NULL AND etag IS NULL`)
    .bind(operation, actor.userId).all<Abandoned>();
  await abortUploads(bucket, uploads.results);
  return { cancelled: true };
}

// La reserva vencida ya no se puede firmar ni confirmar. Si falla el aborto,
// conservar el identificador en D1 para que el próximo barrido vuelva a intentarlo.
export async function expireTransfers(db: D1Database, bucket: R2Bucket) {
  const due = await db.prepare(`SELECT id,pending_key,CASE WHEN etag IS NULL THEN multipart_id END multipart_id FROM media_uploads
    WHERE status IN ('reserved','uploading','verifying','prepared') AND expires_at<=unixepoch()
      AND coalesce(lease_until,0)<=unixepoch() LIMIT 25`)
    .all<Abandoned & { id: string }>();
  await abortUploads(bucket, due.results.filter(row => row.multipart_id));
  if (!due.results.length) return 0;
  const result = await db.prepare(`UPDATE media_uploads SET status='expired',version=version+1,
    updated_at=unixepoch(),lease_until=NULL WHERE id IN (SELECT value FROM json_each(?))
    AND status IN ('reserved','uploading','verifying','prepared') AND expires_at<=unixepoch()
    AND coalesce(lease_until,0)<=unixepoch()`)
    .bind(JSON.stringify(due.results.map(row => row.id))).run();
  return result.meta.changes;
}
