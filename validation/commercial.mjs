import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { current, legacy, statements } from "./upgrade.mjs";

const migration = "0006_commercial_limits.sql";
const tables = ["projects", "project_revisions", "project_events", "user", "account",
  "assets", "revision_assets", "revision_options", "media_uploads", "media_gc"];
const state = `json_array(${tables.map(t => `(SELECT count(*) FROM ${t})`).join(",")},
  (SELECT coalesce(sum(lock_version),0) FROM projects),
  (SELECT coalesce(sum(edit_version),0) FROM project_revisions),
  (SELECT coalesce(sum(size_bytes),0) FROM assets),
  (SELECT coalesce(sum(version),0) FROM media_uploads),
  (SELECT coalesce(sum(version),0) FROM media_gc),
  (SELECT count(*) FROM project_revisions WHERE state='historical'),
  (SELECT count(*) FROM project_revisions WHERE state='published'))`;
const idle = `NOT EXISTS(SELECT 1 FROM media_uploads WHERE
  status IN ('uploading','verifying','reserved','prepared') AND expires_at>unixepoch())`;

export function commercialSql(snapshot) {
  assert.equal(current.at(-1), migration);
  assert.match(snapshot, /^\[\d+(,\d+)*\]$/);
  const names = [...legacy, ...current];
  const history = "(SELECT group_concat(name,',') FROM (SELECT name FROM d1_migrations ORDER BY id))";
  const guard = expr => `INSERT INTO commercial_guard SELECT (${expr})`;
  const batch = ["CREATE TABLE commercial_guard(ok INTEGER NOT NULL CHECK(ok=1))",
    guard(`${history}='${names.slice(0,-1).join(",")}' AND ${state}='${snapshot}' AND ${idle}`)];
  let compared = 0;
  for (const sql of statements(migration)) {
    const table = sql.match(/^DROP TABLE stage_(media_uploads|assets|revision_assets|revision_options);?$/)?.[1];
    if (table) {
      batch.push(guard(`NOT EXISTS(SELECT * FROM stage_${table} EXCEPT SELECT * FROM ${table})
        AND NOT EXISTS(SELECT * FROM ${table} EXCEPT SELECT * FROM stage_${table})`));
      compared++;
    }
    batch.push(sql);
  }
  assert.equal(compared, 4);
  batch.push(`INSERT INTO d1_migrations(name) VALUES ('${migration}')`,
    guard(`${history}='${names.join(",")}' AND ${state}='${snapshot}'`), "DROP TABLE commercial_guard");
  return batch.map(sql => sql.replace(/;?$/, ";")).join("\n") + "\n";
}

export async function migrateCommercial(read, lookup, execute) {
  const snapshot = async () => {
    const [row] = await read(`SELECT ${state} AS counts, ${idle} AS idle, unixepoch() AS utc`);
    assert.equal(row.idle, 1, "Transferencias activas");
    assert.ok(Math.abs(Date.now() - row.utc * 1000) < 60000);
    return row;
  };
  const before = await snapshot();
  const timestamp = new Date(before.utc * 1000).toISOString();
  const { bookmark } = await lookup(timestamp);
  assert.match(bookmark, /^(?:[0-9a-f]{8}-){3}[0-9a-f]{32}$/i);
  assert.ok(bookmark === (await lookup(timestamp)).bookmark);
  const after = await snapshot();
  assert.ok(before.counts === after.counts && after.utc >= before.utc && after.utc - before.utc < 60);
  const record = `Time Travel UTC ${timestamp} · SHA-256 del bookmark ${createHash("sha256").update(bookmark).digest("hex")}`;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${record}\n`);
  console.log(record);
  const file = join(process.env.RUNNER_TEMP, "commercial.sql");
  writeFileSync(file, commercialSql(before.counts), { flag: "wx", mode: 0o600 });
  console.log("Inicio de importación única 0006");
  execute(file);
  const [result] = await read(`SELECT ${state} AS counts`);
  assert.equal(result.counts, before.counts);
  console.log("OK · inventario conservado", result.counts);
}
