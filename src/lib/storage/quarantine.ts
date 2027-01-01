// La búsqueda por cada clave usa los índices parciales de reservas y asset_references.
// No depender de que el proceso de expiración haya terminado para proteger una reserva.
export const free = `NOT EXISTS (
  SELECT 1 FROM assets a JOIN revision_assets m ON m.asset_id=a.id WHERE a.storage_key=g.storage_key
) AND ${["pending_key=g.storage_key", "final_key=g.storage_key",
  "source_id=(SELECT id FROM assets WHERE storage_key=g.storage_key)"].map(match =>
    `NOT EXISTS (SELECT 1 FROM media_uploads WHERE ${match}
      AND status IN ('reserved','uploading','verifying','prepared'))`).join(" AND ")}`;
