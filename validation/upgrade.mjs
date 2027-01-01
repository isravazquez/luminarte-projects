import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Ensayo local. Sin cliente remoto, endpoints ni credenciales.
export const legacy = ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"];
export const current = ["0000_initial.sql", "0001_editorial_guards.sql", "0002_editorial_guard.sql",
  "0003_identity.sql", "0004_revision_options.sql", "0005_media_uploads.sql", "0006_commercial_limits.sql", "0007_media_lifecycle.sql"];
export function statements(file) {
  assert.ok(current.includes(file));
  return readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
    .map(sql => sql.trim()).filter(Boolean);
}

export const schema = `SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT GLOB 'sqlite_*' AND name NOT IN ('_cf_KV','d1_migrations') ORDER BY type,name`;
export function definitions(files) {
  const reference = new DatabaseSync(":memory:");
  try {
    for (const sql of files.flatMap(statements)) reference.exec(sql);
    return reference.prepare(schema).all().map(row => ({ ...row }));
  } finally {
    reference.close();
  }
}
