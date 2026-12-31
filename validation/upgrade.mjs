import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

// Ensayo local. Sin cliente remoto, endpoints ni credenciales.
export const legacy = ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"];
export const current = ["0000_initial.sql", "0001_editorial_guards.sql", "0002_editorial_guard.sql",
  "0003_identity.sql", "0004_revision_options.sql", "0005_media_uploads.sql", "0006_commercial_limits.sql"];
export function statements(file) {
  const old = legacy.includes(file);
  assert.ok(old || current.includes(file));
  const dir = old ? "experiments/cloudflare-poc/migrations" : "migrations";
  return readFileSync(`${dir}/${file}`, "utf8").split("--> statement-breakpoint")
    .map(sql => sql.trim()).filter(sql => sql && !(old && sql.startsWith("CREATE TABLE `mock_mail`")));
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

export async function checkSchema(db, files) {
  assert.deepEqual((await db.prepare(schema).all()).results, definitions(files));
  assert.deepEqual((await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all()).results
    .map(row => row.name), files === legacy ? legacy : [...legacy, ...files]);
  assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
  assert.equal((await db.prepare("PRAGMA foreign_key_check").all()).results.length, 0);
}

// No basta contar filas: rechazar incluso una edición de las dos pruebas autorizadas.
const examples = `SELECT p.id,p.slug,r.id,r.state,r.name,r.description,a.kind,a.position,a.storage_key
  FROM projects p JOIN project_revisions r ON r.project_id=p.id JOIN revision_assets a ON a.revision_id=r.id`;
const allowed = `VALUES
  ('ar-lit','ar-lit','ar-lit','published','AR · lit','160 × 85 × 16 cm · Prueba sintética','model',0,'/examples/lit.glb'),
  ('ar-lit','ar-lit','ar-lit','published','AR · lit','160 × 85 × 16 cm · Prueba sintética','video',0,'/examples/test.mp4'),
  ('ar-plain','ar-plain','ar-plain','published','AR · plain','160 × 85 × 16 cm · Prueba sintética','model',0,'/examples/plain.glb')`;
export const source = `(SELECT count(*) FROM user)=1 AND (SELECT count(*) FROM account)=1
  AND NOT EXISTS(SELECT 1 FROM session)
  AND EXISTS(SELECT 1 FROM user u JOIN account a ON a.user_id=u.id
    WHERE u.role='admin' AND u.status='active' AND u.email_verified=1
    AND a.provider_id='google' AND length(a.account_id)>0 AND a.password IS NULL
    AND a.access_token IS NULL AND a.refresh_token IS NULL AND a.id_token IS NULL)
  AND (SELECT count(*) FROM projects)=2 AND (SELECT count(*) FROM project_revisions)=2
  AND (SELECT count(*) FROM revision_assets)=3
  AND NOT EXISTS(${allowed} EXCEPT ${examples})
  AND (SELECT count(*) FROM d1_migrations)=3
  AND (SELECT group_concat(name,',') FROM (SELECT name FROM d1_migrations ORDER BY id))='${legacy.join(",")}'`;

const quote = value => `'${value.replaceAll("'", "''")}'`;

// Sólo metadatos de escritura. No copiar identificadores ni contenido al SQL.
// Complementa el inventario exacto de source; se vuelve a evaluar antes del DDL.
export const writeState = `json_array(
  (SELECT updated_at FROM user), (SELECT updated_at FROM account),
  (SELECT updated_at FROM projects WHERE id='ar-lit'),
  (SELECT updated_at FROM projects WHERE id='ar-plain'),
  (SELECT updated_at FROM project_revisions WHERE id='ar-lit'),
  (SELECT updated_at FROM project_revisions WHERE id='ar-plain'),
  (SELECT count(*) FROM rate_limit), (SELECT max(last_request) FROM rate_limit),
  (SELECT sum("count") FROM rate_limit), (SELECT count(*) FROM verification),
  (SELECT max(updated_at) FROM verification))`;
// SQLite 3.54.0 no actualiza el calificador en CHECK ni en el índice parcial
// al renombrar. Sólo estas definiciones transitorias desaparecen en 0005.
function bridgeStatements(file) {
  const sql = statements(file);
  if (file !== "0000_initial.sql" && file !== "0004_revision_options.sql") return sql;
  return sql.map(statement => {
    const table = statement.match(/^CREATE TABLE `(assets|revision_assets|revision_options)` /)?.[1]
      ?? (statement.startsWith("CREATE UNIQUE INDEX `asset_content` ON `assets`") ? "assets" : null);
    return table ? statement.replaceAll(`"${table}".`, "") : statement;
  });
}

export function upgradeStatements(state) {
  const expected = definitions(legacy);
  const rows = expected.map(({ type, name, sql }) => `(${[type, name, sql].map(quote).join(",")})`);
  const batch = [
    `CREATE TABLE upgrade_guard(ok INTEGER NOT NULL CHECK(ok=1))`,
    `INSERT INTO upgrade_guard SELECT (${source})`,
    `INSERT INTO upgrade_guard SELECT (SELECT count(*) FROM (${schema}))=${expected.length + 1}
      AND NOT EXISTS(VALUES ${rows.join(",")} EXCEPT SELECT * FROM (${schema}))`,
  ];
  if (state !== undefined) {
    assert.ok(typeof state === "string" && /^\[(?:\d+|null)(?:,(?:\d+|null)){10}\]$/.test(state));
    batch.push(`INSERT INTO upgrade_guard SELECT ${writeState}=${quote(state)}`);
  }
  const auth = ["user", "account", "rate_limit", "verification"];
  for (const table of auth) batch.push(`CREATE TABLE prior_${table} AS SELECT * FROM ${table}`);
  for (const table of ["revision_assets", "project_revisions", "projects", "session",
    "account", "user", "rate_limit", "verification"]) {
    batch.push(`DROP TABLE ${table}`);
  }
  batch.push(...bridgeStatements(current[0]));
  for (const table of auth) batch.push(`INSERT INTO ${table} SELECT * FROM prior_${table}`);
  batch.push(...current.slice(1).flatMap(bridgeStatements));
  for (const table of auth) {
    batch.push(`INSERT INTO upgrade_guard SELECT NOT EXISTS(SELECT * FROM prior_${table} EXCEPT SELECT * FROM ${table})
      AND NOT EXISTS(SELECT * FROM ${table} EXCEPT SELECT * FROM prior_${table})`, `DROP TABLE prior_${table}`);
  }
  batch.push(`INSERT INTO upgrade_guard SELECT (SELECT count(*) FROM active_google WHERE role='admin')=1
    AND NOT EXISTS(SELECT 1 FROM session) AND NOT EXISTS(SELECT 1 FROM projects)
    AND NOT EXISTS(SELECT 1 FROM project_revisions) AND NOT EXISTS(SELECT 1 FROM revision_assets)
    AND NOT EXISTS(SELECT 1 FROM assets) AND NOT EXISTS(SELECT 1 FROM media_uploads)
    AND NOT EXISTS(SELECT 1 FROM project_events) AND NOT EXISTS(SELECT 1 FROM revision_options)
    AND NOT EXISTS(SELECT 1 FROM media_gc)`);
  for (const file of current) batch.push(`INSERT INTO d1_migrations(name) VALUES (${quote(file)})`);
  batch.push(`INSERT INTO upgrade_guard SELECT (SELECT count(*) FROM d1_migrations)=${legacy.length + current.length}
    AND (SELECT group_concat(name,',') FROM (SELECT name FROM d1_migrations ORDER BY id))
      =${quote([...legacy, ...current].join(","))}`);
  batch.push("DROP TABLE upgrade_guard");
  return batch;
}

export async function upgradeBatch(db) {
  await checkSchema(db, legacy);
  assert.ok(await db.prepare(`SELECT 1 WHERE ${source}`).first(), "Origen incompatible");
  return upgradeStatements().map(sql => db.prepare(sql));
}

export function bridgeSql(state) {
  return upgradeStatements(state).map(sql => sql.replace(/;?$/, ";")).join("\n") + "\n";
}

// Sólo generar el fichero para revisión. La ejecución remota requiere autorización independiente.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.deepEqual(process.argv.slice(2), ["--sql"]);
  process.stdout.write(bridgeSql());
}
