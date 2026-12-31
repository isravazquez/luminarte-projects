import { requireAccess, type Actor } from "../db/access.ts";
import { editProject } from "../db/editorial.ts";
import { keys, maxFiles, transfer, validateFiles, type Intent, type Upload } from "./contracts.ts";

type Row = {
  id: string; asset_id: string; method: Upload["method"]; status: Upload["status"];
  version: number; result: string | null; multipart_id: string | null; etag: string | null;
};

async function fingerprint(input: Intent) {
  const text = JSON.stringify(input, (_, value) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function read(db: D1Database, actor: Actor, operation: string, intent: string) {
  return db.prepare(`SELECT id,asset_id,method,CASE WHEN expires_at<=unixepoch()
      AND status IN ('reserved','uploading','verifying','prepared') THEN 'expired' ELSE status END AS status,
      version,result,multipart_id,etag
    FROM media_uploads WHERE operation_id=? AND user_id=? AND intent=? ORDER BY slot`)
    .bind(operation, actor.userId, intent);
}

export async function reserve(db: D1Database, actor: Actor, operation: string, input: Intent) {
  const { files, projectId, base, copyFrom, coverSlot } = input;
  validateFiles(files);
  if (!files.length || (coverSlot !== null && files[coverSlot]?.kind !== "image") ||
    (copyFrom && (base || copyFrom === projectId)) || !/^[0-9a-f-]{36}$/.test(operation)) {
    throw new Error("media:intent");
  }
  const intent = await fingerprint(input);
  const access = requireAccess(db, actor, false);
  const select = read(db, actor, operation, intent);
  const current = async () => (await db.batch<Row>([access, select]))[1].results;
  const previous = await current();
  if (previous.length === files.length) return previous;
  const statements = [access, db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
    WHERE EXISTS (SELECT 1 FROM media_uploads WHERE operation_id=?) OR
      EXISTS (SELECT 1 FROM projects WHERE id=?)<>?`).bind(operation, projectId, Number(!!base))];
  // Acotar las reservas simultáneas incluso al abrir varias pestañas.
  statements.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict' WHERE
    (SELECT count(*) FROM media_uploads WHERE user_id=? AND status IN
      ('reserved','uploading','verifying','prepared') AND expires_at>unixepoch())+?>${2 * maxFiles}`)
    .bind(actor.userId, files.length));
  if (copyFrom) statements.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS
    (SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL)`).bind(copyFrom));
  if (base) statements.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict' WHERE NOT EXISTS (
    SELECT 1 FROM projects p LEFT JOIN project_revisions d ON d.project_id=p.id AND d.state='draft'
    WHERE p.id=? AND p.archived_at IS NULL AND p.lock_version=? AND d.id IS ? AND d.edit_version IS ?
  )`).bind(projectId, base.lockVersion, base.draft?.revisionId ?? null, base.draft?.editVersion ?? null));
  const ids = files.map(() => crypto.randomUUID());
  const model = files.findIndex(f => f.kind === "model");
  // Tres SELECT por sentencia (90 parámetros de 100). Insertar el GLB primero
  // para que el USDZ pueda resolver su identidad incluso si se reutiliza.
  const selectFile = `SELECT ?,?,?,?,?,?,?,?,a.id,CASE WHEN ? AND a.id IS NOT NULL THEN a.id ELSE ? END,
        (SELECT asset_id FROM media_uploads WHERE operation_id=? AND slot=?),?,?,?,?,?,
        CASE WHEN a.id IS NULL THEN ? WHEN ? THEN 'copy' ELSE 'reuse' END,
        CASE WHEN a.id IS NULL THEN ? END,CASE WHEN a.id IS NULL OR ? THEN ? END,
        CASE WHEN a.id IS NOT NULL AND ? THEN 'prepared' ELSE 'reserved' END,unixepoch()+86400
      FROM (SELECT 1) LEFT JOIN assets a ON a.project_id=? AND a.sha256=? AND a.status='ready'
      WHERE (? IS NULL OR a.id=?) AND (a.id IS NULL OR
        (a.kind=? AND a.size_bytes=? AND a.mime_type=? AND EXISTS (
          SELECT 1 FROM projects WHERE id=a.project_id AND archived_at IS NULL)))`;
  const slots = files.map((_, i) => i).filter(i => i !== model);
  if (model >= 0) slots.unshift(model);
  while (slots.length) {
    const group = slots.splice(0, slots[0] === model ? 1 : 3);
    const params = group.flatMap(slot => {
      const file = files[slot], id = ids[slot];
      const key = keys(projectId, id, file.mimeType);
      const source = file.sourceId ?? null;
      // Resolver por digest solo en destino. Una copia exige el origen explícito autorizado.
      return [id, operation, slot, actor.userId, projectId, copyFrom ? "copy" : base ? "edit" : "new",
        JSON.stringify(base), intent, Number(!copyFrom), id, operation, file.kind === "usdz" ? model : null,
        file.kind, file.originalName, file.mimeType, file.sizeBytes, file.sha256, transfer(file.sizeBytes).method,
        Number(!!copyFrom), key.pending, Number(!!copyFrom), key.final, Number(!copyFrom),
        source && copyFrom ? copyFrom : projectId, file.sha256, source, source, file.kind, file.sizeBytes, file.mimeType];
    });
    statements.push(db.prepare(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,
      base,intent,source_id,asset_id,model_asset_id,kind,original_name,mime_type,size_bytes,sha256,
      method,pending_key,final_key,status,expires_at)
      ${group.map(() => selectFile).join(" UNION ALL ")}`).bind(...params));
  }
  statements.push(db.prepare(`INSERT INTO editorial_guard SELECT 'conflict'
    WHERE (SELECT count(*) FROM media_uploads WHERE operation_id=?)<>?`).bind(operation, files.length), select);
  try {
    return (await db.batch<Row>(statements)).at(-1)!.results;
  } catch (error) {
    const retry = await current();
    if (retry.length === files.length) return retry;
    throw error;
  }
}

// Contrato interno: solo el verificador de almacenamiento puede declarar prepared.
export async function advance(db: D1Database, actor: Actor, id: string, version: number,
  change: { status: "uploading"; multipartId?: string } | { status: "verifying"; etag?: string } |
    { status: "prepared"; etag: string } | { status: "cancelled" } | { status: "failed"; reason?: string }) {
  const { status } = change;
  const multipart = status === "uploading" ? change.multipartId ?? null : null;
  const etag = status === "prepared" || status === "verifying" ? change.etag ?? null : null;
  if (status === "prepared" && !etag) throw new Error("media:identity");
  const result = await db.batch<Row>([
    requireAccess(db, actor, false),
    db.prepare(`UPDATE media_uploads SET status=?,version=version+1,updated_at=unixepoch(),
      multipart_id=coalesce(?,multipart_id),etag=coalesce(?,etag),error=?,
      lease_until=CASE WHEN ?='verifying' THEN unixepoch()+120 END
      WHERE id=? AND user_id=? AND version=? AND (?<>'uploading' OR method<>'multipart' OR ? IS NOT NULL)
      AND (? IN ('cancelled','failed') OR (
        (mode<>'edit' OR EXISTS (SELECT 1 FROM projects WHERE id=media_uploads.project_id
          AND archived_at IS NULL AND lock_version=json_extract(media_uploads.base,'$.lockVersion')))
        AND (method<>'copy' OR EXISTS (SELECT 1 FROM assets a JOIN projects p ON p.id=a.project_id
          WHERE a.id=media_uploads.source_id AND p.archived_at IS NULL))))`)
      .bind(status, multipart, etag, status === "failed" ? change.reason ?? null : null,
        status, id, actor.userId, version, status, multipart, status),
    db.prepare(`SELECT id,asset_id,method,status,version,result,multipart_id,etag FROM media_uploads
      WHERE id=? AND user_id=?`).bind(id, actor.userId),
  ]);
  const row = result[2].results[0];
  if (!row || row.version !== version + 1 || row.status !== status ||
    (etag && row.etag !== etag) || (multipart && row.multipart_id !== multipart)) throw new Error("media:conflict");
  return row;
}

export function expire(db: D1Database) {
  // Los multipart abiertos requieren primero el aborto R2 de expireTransfers.
  return db.prepare(`UPDATE media_uploads SET status='expired',version=version+1,updated_at=unixepoch(),lease_until=NULL
    WHERE id IN (SELECT id FROM media_uploads WHERE status IN ('reserved','uploading','verifying','prepared')
      AND multipart_id IS NULL AND expires_at<=unixepoch() AND coalesce(lease_until,0)<=unixepoch() LIMIT 50)`).run();
}

export async function cancel(db: D1Database, actor: Actor, operation: string) {
  const [, update] = await db.batch([
    requireAccess(db, actor, false),
    db.prepare(`UPDATE media_uploads SET status='cancelled',version=version+1,
      updated_at=unixepoch(),lease_until=NULL WHERE operation_id=? AND user_id=?
      AND status IN ('reserved','uploading','verifying','prepared') AND expires_at>unixepoch()`)
      .bind(operation, actor.userId),
  ]);
  return update.meta.changes;
}

// Solo reutilizaciones sin objetos propios. Los demás grupos requieren conciliar R2.
export function purgeReceipts(db: D1Database) {
  return db.prepare(`DELETE FROM media_uploads WHERE operation_id IN (
    SELECT u.operation_id FROM media_uploads u
    WHERE u.status IN ('committed','cancelled','expired','failed') AND u.expires_at<=unixepoch()-604800
      AND NOT EXISTS (SELECT 1 FROM media_uploads s WHERE s.operation_id=u.operation_id
        AND (s.method<>'reuse' OR s.status IN ('reserved','uploading','verifying','prepared')
          OR max(s.updated_at,s.expires_at)>unixepoch()-604800))
    LIMIT 10
  )`).run();
}

export async function commit(db: D1Database, actor: Actor, operation: string, input: Intent) {
  const intent = await fingerprint(input);
  const load = async () => (await db.batch<Row>([requireAccess(db, actor, false),
    read(db, actor, operation, intent)]))[1].results;
  const rows = await load();
  if (!rows.length || rows.length !== input.files.length) throw new Error("media:conflict");
  if (rows[0].result) return JSON.parse(rows[0].result) as Awaited<ReturnType<typeof editProject>>;
  const positions = { model: 0, usdz: 0, video: 0, image: 0 };
  const model = rows[input.files.findIndex(f => f.kind === "model")]?.asset_id;
  const { files, coverSlot, copyFrom, ...write } = input;
  const media = files.map(({ kind }, i) => ({ assetId: rows[i].asset_id, kind, position: positions[kind]++,
    altText: files[i].altText ?? null, modelAssetId: kind === "usdz" ? model : null,
    keepWithNewModel: files[i].keepWithNewModel }));
  try {
    return await editProject(db, actor, { ...write, media, coverId: coverSlot === null ? null : rows[coverSlot].asset_id },
      { operation, intent, copyFrom });
  } catch (error) {
    const receipt = (await load())[0]?.result;
    if (receipt) return JSON.parse(receipt) as Awaited<ReturnType<typeof editProject>>;
    throw error;
  }
}
