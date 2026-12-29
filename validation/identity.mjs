import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { checkSchema } from "../experiments/cloudflare-poc/validation/preflight.mjs";

export const legacy = ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"];
export const history = ["0000_initial.sql", "0001_editorial_guards.sql", "0002_editorial_guard.sql",
  "0003_identity.sql", "0004_revision_options.sql", "0005_media_uploads.sql"];

// Sólo se admite inicializar una base vacía. No reanudar automáticamente una serie parcial.
export async function requireEmpty(db) {
  const object = await db.prepare(`SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'
    AND name <> '_cf_KV' LIMIT 1`).first();
  assert.ok(!object, "Destino no vacío");
}

// Nunca seleccionar credenciales ni sesiones. El origen sólo expone una función de consulta.
const identity = `SELECT u.id, u.name, u.email, a.id AS link, a.account_id AS subject
  FROM user u JOIN account a ON a.user_id=u.id
  WHERE u.role='admin' AND u.status='active' AND u.email_verified=1
    AND a.provider_id='google' AND a.password IS NULL AND a.access_token IS NULL
    AND a.refresh_token IS NULL AND a.id_token IS NULL
    AND (SELECT count(*) FROM user)=1 AND (SELECT count(*) FROM account)=1`;

export async function rehearse(query, db) {
  checkSchema(query, legacy, false);
  assert.ok(query("PRAGMA quick_check")[0]?.quick_check === "ok" && !query("PRAGMA foreign_key_check").length);
  const [admin] = query(identity);
  assert.ok(admin && /^[\x21-\x7e]{1,255}$/.test(admin.subject) && !["null", "undefined"].includes(admin.subject)
    && admin.link && admin.id && admin.email, "Origen sin administrador único compatible");
  const [log, integrity, foreign, state, schema] = await db.batch([
    "SELECT name FROM d1_migrations ORDER BY id", "PRAGMA quick_check", "PRAGMA foreign_key_check",
    `SELECT (SELECT count(*) FROM user) users, (SELECT count(*) FROM account) accounts,
      (SELECT count(*) FROM session) sessions, (SELECT count(*) FROM projects) projects,
      (SELECT count(*) FROM active_google) active, (SELECT count(*) FROM media_uploads) uploads`,
    `SELECT type, count(*) n FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
      AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name <> 'd1_migrations' GROUP BY type`,
  ].map(sql => db.prepare(sql)));
  assert.deepEqual(log.results.map(row => row.name), history);
  assert.deepEqual(Object.fromEntries(schema.results.map(row => [row.type, row.n])),
    { table: 13, index: 30, view: 2, trigger: 25 });
  assert.ok(integrity.results[0]?.quick_check === "ok" && !foreign.results.length);
  const counts = state.results[0];
  assert.ok(!counts.sessions && !counts.projects && !counts.uploads);
  const matches = async () => {
    const row = await db.prepare(identity).first();
    return row && isDeepStrictEqual({ ...admin }, { ...row });
  };
  if (counts.users || counts.accounts) {
    assert.ok(counts.active === 1 && await matches(), "Destino ocupado o incompatible");
    return "unchanged";
  }
  const now = Date.now();
  // Comprobar también dentro del lote: una escritura concurrente o ignorada debe abortarlo.
  await db.batch([
    db.prepare(`INSERT INTO editorial_guard SELECT 'access' WHERE EXISTS(SELECT 1 FROM user)
      OR EXISTS(SELECT 1 FROM account)`),
    db.prepare(`INSERT INTO user(id,name,email,role,status,email_verified)
      VALUES (?,?,?,'admin','active',1)`)
      .bind(admin.id, admin.name, admin.email),
    db.prepare(`INSERT INTO account(id,user_id,provider_id,account_id,updated_at) VALUES (?,?,'google',?,?)`)
      .bind(admin.link, admin.id, admin.subject, now),
    db.prepare(`INSERT INTO editorial_guard SELECT 'access' WHERE NOT EXISTS(
      SELECT 1 FROM active_google WHERE id=? AND subject=? AND role='admin')`).bind(admin.id, admin.subject),
  ]);
  assert.ok(await matches(), "Identidad no confirmada: detener antes de publicar");
  return "copied";
}
