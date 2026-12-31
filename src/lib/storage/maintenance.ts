import { createHash } from "node:crypto";
import { keys, maxFiles } from "./contracts.ts";
import { claimDeletion, confirmAbsent, free, quarantine, type Order } from "./quarantine.ts";

const control = "maintenance/7g.json";
const week = 604800;
const active = ["reserved", "uploading", "verifying", "prepared"];
type Cursor = { asset: string; objects: string; operation: string; slot: number; mature: boolean;
  retained: boolean; deleting: number; quarantined: number };
const initial = (): Cursor => ({ asset: "", objects: "", operation: "", slot: 0, mature: false,
  retained: false, deleting: 0, quarantined: 0 });
type Options = { apply?: boolean; cursor?: Cursor; task?: "sweep" | "inventory" | "receipts" };
type Upload = {
  id: string; operation_id: string; status: string; pending_key: string | null; final_key: string | null;
  multipart_id: string | null; etag: string | null; expires_at: number; updated_at: number;
  project_id: string; asset_id: string; mime_type: string; size_bytes: number; sha256: string;
};
type Entry = {
  storage_key: string; available: number; state: Order["state"] | null;
  asset: string | null; owner: string | null; mime: string | null; bytes: number | null;
  digest: string | null; ready: string | null; name: string | null;
  upload: string | null; status: string | null; pending: string | null; final: string | null;
  project: string | null; target: string | null; type: string | null; size: number | null;
  sha: string | null; tag: string | null; expires: number | null; confirmed: number; targetExists: number;
};
type Event = { code: string; ref: string };
const reference = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 20);

// Un lote por evento, nunca en el camino de una solicitud HTTP. El reloj del
// evento selecciona el trabajo; las fechas de corte siempre proceden de D1.
export function maintenanceTimer(db: D1Database, bucket: R2Bucket, apply = false) {
  let cursor: Cursor | undefined;
  return async (time: number) => {
    const result = await scheduledMaintenance(time, db, bucket, apply, cursor);
    if (!apply && !result.events.some(e => ["interrupted", "busy"].includes(e.code))) cursor = result.cursor;
  };
}

export async function scheduledMaintenance(time: number, db: D1Database, bucket: R2Bucket, apply = false, cursor?: Cursor) {
  const tasks = ["inventory", "sweep", "inventory", "receipts"] as const;
  const task = tasks[Math.floor(time / 900000) % tasks.length];
  const result = await reconcile(db, bucket, { task, apply, cursor });
  const { cursor: _private, ...summary } = result;
  console.info(JSON.stringify({ service: "media-maintenance", task, ...summary }));
  return result;
}

// El ETag por sí solo puede repetirse al reescribir los mismos bytes.
const identity = (o: R2Object) => JSON.stringify([o.etag, o.version, o.size, o.uploaded.getTime()]);

function inventory(db: D1Database, names: string[]) {
  return db.prepare(`WITH g AS (SELECT value storage_key FROM json_each(?))
    SELECT g.storage_key, (${free}) available, q.state,
      a.id asset,a.project_id owner,a.mime_type mime,a.size_bytes bytes,a.sha256 digest,
      a.status ready,a.public_key name,u.id upload,u.status,u.pending_key pending,u.final_key final,
      u.project_id project,u.asset_id target,u.mime_type type,u.size_bytes size,u.sha256 sha,
      u.etag tag,u.expires_at expires, EXISTS(SELECT 1 FROM assets WHERE id=u.asset_id) targetExists,
      EXISTS(SELECT 1 FROM assets f WHERE f.storage_key=u.final_key
        AND f.id=u.asset_id AND f.project_id=u.project_id AND f.status='ready'
        AND f.sha256=u.sha256 AND f.mime_type=u.mime_type AND f.size_bytes=u.size_bytes) confirmed
    FROM g LEFT JOIN media_gc q ON q.storage_key=g.storage_key
    LEFT JOIN assets a ON a.storage_key=g.storage_key
    LEFT JOIN media_uploads u ON u.pending_key=g.storage_key OR u.final_key=g.storage_key`)
    .bind(JSON.stringify(names)).all<Entry>();
}

function matchesFinal(object: R2Object, id: string, mime: string, size: number, digest: string) {
  return object.size === size && object.httpMetadata?.contentType === mime &&
    object.checksums.toJSON().sha256 === digest && object.customMetadata?.reservation === id &&
    object.customMetadata.profile === "7d-1";
}

// Un único objeto privado de coordinación. La escritura condicional evita dos
// propietarios; tras una interrupción se repite la última página sin confirmar.
export async function reconcile(db: D1Database, bucket: R2Bucket, options: Options = {}) {
  const apply = options.apply === true;
  const events: Event[] = [];
  const report = { mode: apply ? "apply" : "dry-run", checked: 0, expired: 0, aborted: 0,
    quarantined: 0, deleted: 0, recovered: 0, purged: 0, events, cursor: initial() };
  function record(code: string, key: string) {
    events.push({ code, ref: reference(key) });
  }
  let token = "";
  let until = 0;
  const canWrite = () => {
    if (!apply || !token || Date.now() >= until - 60000) throw Error("maintenance:lease");
  };
  const progress = report.cursor;
  let now = 0;
  const visited = new Set<string>();
  try {
    const state = await bucket.get(control);
    if (state && (state.size > 8192 || state.customMetadata?.purpose !== "media-maintenance-v1")) {
      await state.body.cancel();
      throw Error("maintenance:state");
    }
    const saved = state ? await state.json<{ until: number; cursor: Cursor }>() : { until: 0, cursor: initial() };
    if (!Number.isSafeInteger(saved.until) || !saved.cursor || !Number.isInteger(saved.cursor.slot) ||
      saved.cursor.slot < 0 || saved.cursor.slot >= maxFiles || typeof saved.cursor.mature !== "boolean" ||
      typeof saved.cursor.retained !== "boolean" ||
      ![saved.cursor.asset, saved.cursor.objects, saved.cursor.operation].every(v => typeof v === "string")) {
      throw Error("maintenance:state");
    }
    if (saved.until > Date.now()) { record("busy", control); return report; }
    const from = !apply && options.cursor ? options.cursor : saved.cursor;
    Object.assign(progress, from);
    if (apply) {
      until = Date.now() + 20 * 60000;
      const lock = await bucket.put(control, JSON.stringify({ cursor: from, until, run: crypto.randomUUID() }), {
        customMetadata: { purpose: "media-maintenance-v1" },
        onlyIf: state ? { etagMatches: state.etag } : { etagDoesNotMatch: "*" },
      });
      if (!lock) { record("busy", control); return report; }
      token = lock.etag;
    }
    const clock = await db.prepare("SELECT unixepoch() AS now").first<number>("now");
    if (!clock || !Number.isSafeInteger(clock)) throw Error("maintenance:clock");
    now = clock;

    if (!options.task || options.task === "sweep") {
      for (const phase of ["deleting", "quarantined"] as const) {
        const offset = apply ? 0 : progress[phase];
        const due = await db.prepare(`SELECT * FROM media_gc WHERE state=? AND next_check_at<=?
          ORDER BY next_check_at,rowid LIMIT 2 OFFSET ?`).bind(phase, now, offset).all<Order>();
        for (const order of due.results) await finish(order);
        progress[phase] = !apply && due.results.length === 2 ? offset + 2 : 0;
      }
      await expire();
    }
    if (!options.task || options.task === "receipts") await receipts();
    if (!options.task || options.task === "inventory") await scan();
    if (apply) {
      canWrite();
      const closed = await bucket.put(control, JSON.stringify({ cursor: progress, until: 0 }), {
        customMetadata: { purpose: "media-maintenance-v1" },
        onlyIf: { etagMatches: token },
      });
      if (!closed) throw Error("maintenance:lease");
    }
  } catch {
    // No publicar errores del proveedor: pueden contener claves, URLs o parámetros.
    // No adelantar el cursor ni liberar anticipadamente un bloqueo de resultado incierto.
    record("interrupted", control);
  }
  return report;

  async function scan() {
    // Dos direcciones independientes: LIST no puede detectar un binario desaparecido.
    const assets = await db.prepare(`SELECT storage_key FROM assets WHERE storage_key>?
      ORDER BY storage_key LIMIT 7`).bind(progress.asset).all<{ storage_key: string }>();
    const page = await bucket.list({ limit: 7, cursor: progress.objects || undefined });
    const names = new Set(assets.results.map(row => row.storage_key));
    for (const item of page.objects) if (item.key !== control) names.add(item.key);
    await checkObjects(names);
    progress.asset = assets.results.length === 7 ? assets.results[6].storage_key : "";
    progress.objects = page.truncated ? page.cursor : "";
  }

  async function checkObjects(names: Set<string>, optional = false) {
    const entries = await inventory(db, [...names]);
    if (entries.results.length !== names.size) throw Error("maintenance:inventory");
    for (const entry of entries.results) {
      const key = entry.storage_key;
      if (visited.has(key) || entry.state || (entry.status && active.includes(entry.status))) continue;
      visited.add(key);
      const object = await bucket.head(key);
      report.checked++;
      if (!object) {
        if (!optional || entry.asset) record("missing", key);
        continue;
      }
      const issue = await inspect(entry, object);
      if (issue) { record(issue, key); continue; }
      if (!entry.available) continue;
      if (apply) {
        canWrite();
        if (!await quarantine(db, key, identity(object))) continue;
      }
      report.quarantined++;
      record("quarantine", key);
    }
  }

  async function inspect(row: Entry, object: R2Object) {
    const key = row.storage_key;
    if (!object.version || !object.etag || object.key !== key) return "identity";
    if (row.asset) {
      if (!row.owner || !row.mime || !row.digest || !row.bytes || row.ready !== "ready" ||
          !row.name || object.size !== row.bytes || object.checksums.toJSON().sha256 !== row.digest ||
          object.httpMetadata?.contentType !== row.mime) return "asset-mismatch";
      if (!row.available) return null;
      let expected;
      try { expected = keys(row.owner, row.asset, row.mime); }
      catch { return "key-mismatch"; }
      if (key !== expected.final ||
          !matchesFinal(object, row.asset, row.mime, row.bytes, row.digest)) return "unknown-origin";
      if (row.upload && (row.status !== "committed" || row.upload !== row.asset || !row.confirmed ||
          row.final !== key || row.tag !== object.etag ||
          (row.pending && row.pending !== expected.pending))) return "receipt-mismatch";
      // No retirar un definitivo antes de conciliar su provisional.
      if (row.pending && await bucket.head(row.pending)) return "pending-first";
      return null;
    }
    if (!row.upload || !row.project || !row.type || !row.size || !row.sha || !row.expires ||
        !row.status || active.includes(row.status) || row.target !== row.upload) return "unknown-origin";
    if (row.status !== "committed" && row.targetExists) return "receipt-mismatch";
    let expected;
    try { expected = keys(row.project, row.upload, row.type); }
    catch { return "key-mismatch"; }
    if (row.final !== expected.final || (row.pending && row.pending !== expected.pending)) return "key-mismatch";
    if (key === row.final) {
      if (row.status === "committed") return "missing-asset";
      return matchesFinal(object, row.upload, row.type, row.size, row.sha) ? null : "final-mismatch";
    }
    if (key !== row.pending || object.size !== row.size || object.httpMetadata?.contentType !== row.type) {
      return "pending-mismatch";
    }
    const checksum = object.checksums.toJSON().sha256;
    if (checksum && checksum !== row.sha) return "pending-mismatch";
    if (row.status === "committed") {
      const final = await bucket.head(row.final);
      if (!row.confirmed || !final || final.etag !== row.tag || !matchesFinal(final, row.upload, row.type, row.size, row.sha)) {
        return "missing-backup";
      }
    }
    return null;
  }

  async function finish(order: Order) {
    const key = order.storage_key;
    async function defer(issue: string, version = order.version) {
      record(issue, key);
      if (!apply) return;
      canWrite();
      await db.prepare(`UPDATE media_gc SET error=?,next_check_at=unixepoch()+86400,version=version+1
        WHERE storage_key=? AND version=? AND etag=?`).bind(issue, key, version, order.etag).run();
    }
    const rows = (await inventory(db, [key])).results;
    const row = rows[0];
    if (rows.length !== 1 || !row.available || row.state !== order.state ||
        row.asset !== order.asset_id || order.first_unreferenced_at + week > now) {
      return defer("protected");
    }
    const object = await bucket.head(key);
    const resume = order.state === "deleting";
    const issue = !object ? (resume ? null : "missing") :
      identity(object) !== order.etag ? "version-changed" : await inspect(row, object);
    if (issue) return defer(issue);
    if (!apply) { record(object ? "would-delete" : "would-confirm", key); return; }
    canWrite();
    const claimed = resume ? order : await claimDeletion(db, key, order.etag, order.version);
    if (!claimed) { record("protected", key); return; }
    // El binding no ofrece DELETE condicional: solo claves inmutables bajo
    // exclusión D1, sin reservas vigentes ni permisos de escritura reutilizables.
    const locked = await db.prepare(`SELECT 1 FROM media_gc g WHERE storage_key=? AND state='deleting'
      AND version=? AND etag=? AND ${free}`).bind(key, claimed.version, claimed.etag).first();
    if (!locked) { record("protected", key); return; }
    if (object) {
      const latest = await bucket.head(key);
      if (!latest || identity(latest) !== order.etag) return defer("version-changed", claimed.version);
      canWrite();
      await bucket.delete(key);
    }
    if (await bucket.head(key)) return defer("still-present", claimed.version);
    canWrite();
    const result = await confirmAbsent(db, key, claimed.etag, claimed.version);
    if (result[1].meta.changes !== 1) { record("unconfirmed", key); return; }
    if (object) report.deleted++;
    else report.recovered++;
    record(object ? "deleted" : "confirmed", key);
  }

  async function abort(row: Upload) {
    if (!row.multipart_id || row.etag) return true;
    if (!row.pending_key || row.pending_key !== `pending/${row.id}`) {
      record("multipart-mismatch", row.id);
      return false;
    }
    if (apply) {
      canWrite();
      await bucket.resumeMultipartUpload(row.pending_key, row.multipart_id).abort();
    }
    report.aborted++;
    record("abort", row.id);
    return true;
  }

  async function expire() {
    const due = await db.prepare(`SELECT * FROM media_uploads
      WHERE status IN ('reserved','uploading','verifying','prepared') AND expires_at<=?
        AND coalesce(lease_until,0)<=? LIMIT 5`).bind(now, now).all<Upload>();
    const ids = [];
    for (const row of due.results) if (await abort(row)) ids.push(row.id);
    if (!ids.length) return;
    if (!apply) { report.expired = ids.length; return; }
    canWrite();
    const result = await db.prepare(`UPDATE media_uploads SET status='expired',version=version+1,
      updated_at=unixepoch(),lease_until=NULL WHERE id IN (SELECT value FROM json_each(?))
      AND status IN ('reserved','uploading','verifying','prepared') AND expires_at<=unixepoch()
      AND coalesce(lease_until,0)<=unixepoch()`).bind(JSON.stringify(ids)).run();
    report.expired = result.meta.changes;
  }

  async function receipts() {
    // Grupo entero o nada; no perder la procedencia antes de retirar los residuos.
    const rows = (await db.prepare(`SELECT * FROM media_uploads WHERE operation_id=(
      SELECT operation_id FROM media_uploads WHERE operation_id${progress.slot ? ">=" : ">"}? ORDER BY operation_id LIMIT 1)
      ORDER BY slot LIMIT ${maxFiles + 1}`).bind(progress.operation).all<Upload>()).results;
    const mature = rows.every(r => Math.max(r.updated_at, r.expires_at) + week <= now);
    const start = rows[0]?.operation_id === progress.operation && mature === progress.mature ? progress.slot : 0;
    if (!start) progress.retained = false;
    progress.mature = mature;
    progress.slot = 0;
    progress.operation = rows[0]?.operation_id ?? "";
    if (!rows.length || rows.length > maxFiles || rows.some(r => active.includes(r.status))) return;
    // Identidades terminales inmutables. Tras caducar todas las firmas, revisar
    // como máximo diez posiciones por turno antes de purgar el grupo completo.
    const candidates = new Set<string>();
    for (const row of rows.slice(start, start + 5)) {
      if (row.status === "cancelled" || row.status === "failed") {
        if (!await abort(row)) return;
      }
      if (row.pending_key) candidates.add(row.pending_key);
      if (row.final_key && row.status !== "committed") candidates.add(row.final_key);
    }
    if (!mature) {
      if (candidates.size) await checkObjects(candidates, true);
      if (start + 5 < rows.length) progress.slot = start + 5;
      return;
    }
    let remaining = false;
    for (const key of candidates) {
      if (await bucket.head(key)) { remaining = true; break; }
    }
    if (remaining) {
      progress.retained = true;
      await checkObjects(candidates, true);
    }
    if (start + 5 < rows.length) { progress.slot = start + 5; return; }
    if (progress.retained) return;
    if (apply) {
      canWrite();
      const purge = await db.prepare(`DELETE FROM media_uploads WHERE operation_id=? AND NOT EXISTS (
        SELECT 1 FROM media_uploads WHERE operation_id=? AND (status IN ('reserved','uploading','verifying','prepared')
          OR max(updated_at,expires_at)>unixepoch()-604800))`).bind(progress.operation, progress.operation).run();
      if (purge.meta.changes !== rows.length) { record("receipt-mismatch", progress.operation); return; }
    }
    report.purged += rows.length;
    record("purge", progress.operation);
  }
}
