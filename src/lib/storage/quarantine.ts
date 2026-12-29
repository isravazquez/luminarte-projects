// La búsqueda por cada clave usa los índices parciales de reservas y asset_references.
// No depender de que el proceso de expiración haya terminado para proteger una reserva.
export const free = `NOT EXISTS (
  SELECT 1 FROM assets a JOIN revision_assets m ON m.asset_id=a.id WHERE a.storage_key=g.storage_key
) AND ${["pending_key=g.storage_key", "final_key=g.storage_key",
  "source_id=(SELECT id FROM assets WHERE storage_key=g.storage_key)"].map(match =>
    `NOT EXISTS (SELECT 1 FROM media_uploads WHERE ${match}
      AND status IN ('reserved','uploading','verifying','prepared'))`).join(" AND ")}`;

export type Order = {
  storage_key: string; asset_id: string | null; etag: string; version: number;
  state: "quarantined" | "deleting"; first_unreferenced_at: number; next_check_at: number;
};

export function quarantine(db: D1Database, key: string, etag: string) {
  return db.prepare(`INSERT INTO media_gc(storage_key,asset_id,etag,first_unreferenced_at,next_check_at)
    SELECT g.storage_key,a.id,?,unixepoch(),unixepoch()+604800 FROM (SELECT ? storage_key) g
    LEFT JOIN assets a ON a.storage_key=g.storage_key WHERE ${free}
    ON CONFLICT(storage_key) DO NOTHING RETURNING *`).bind(etag, key).first<Order>();
}

export function claimDeletion(db: D1Database, key: string, etag: string, version: number) {
  return db.prepare(`UPDATE media_gc AS g SET state='deleting',version=version+1
    WHERE storage_key=? AND etag=? AND version=? AND state='quarantined'
      AND next_check_at<=unixepoch() AND ${free} RETURNING *`).bind(key, etag, version).first<Order>();
}

// Solo después de comprobar ausencia en R2. Un fallo conserva la orden para reanudar.
export function confirmAbsent(db: D1Database, key: string, etag: string, version: number) {
  const claimed = `SELECT storage_key FROM media_gc g WHERE storage_key=? AND etag=?
    AND version=? AND state='deleting' AND ${free}`;
  return db.batch([
    db.prepare(`DELETE FROM assets WHERE storage_key IN (${claimed})`).bind(key, etag, version),
    db.prepare(`DELETE FROM media_gc WHERE storage_key IN (${claimed})`).bind(key, etag, version),
  ]);
}
