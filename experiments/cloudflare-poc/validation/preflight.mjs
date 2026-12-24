import assert from "node:assert/strict";

export const validationDatabaseId = "bdefdd6b-bce5-4d08-b49c-b429d783aec0";
const worker = "luminarte-projects";
const database = "luminarte-projects-db";

export async function checkTarget(config, env, request = fetch, { requireTimeTravel = false } = {}) {
  const uuid = validationDatabaseId;
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  assert.match(account, /^[a-f0-9]{32}$/);
  assert.ok(env.CLOUDFLARE_API_TOKEN);
  assert.match(env.WORKERS_SUBDOMAIN, /^[a-z0-9-]+$/);
  assert.equal(env.D1_DATABASE_ID, uuid);
  assert.equal(env.INITIALIZE_D1, "false");
  assert.equal(config.name, worker);
  assert.equal(config.vars.VALIDATION_ORIGIN, `https://${worker}.${env.WORKERS_SUBDOMAIN}.workers.dev`);
  assert.equal(config.d1_databases.length, 1);
  const [db] = config.d1_databases;
  assert.equal(db.binding, "DB");
  assert.equal(db.database_id, uuid);
  assert.equal(db.database_name, database);

  async function get(path) {
    const response = await request(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    const body = await response.json().catch(() => { throw new Error("Respuesta Cloudflare inválida"); });
    const diagnostic = `${path}: HTTP ${response.status}, código ${Number(body.errors?.[0]?.code)}`;
    assert.ok(response.status === 200 && body.success === true && Array.isArray(body.errors) &&
      !body.errors.length && body.result, diagnostic);
    return body.result;
  }
  const info = await get(`d1/database/${uuid}`);
  assert.equal(info.uuid, uuid);
  assert.equal(info.name, database);
  const domain = await get("workers/subdomain");
  assert.equal(domain.subdomain, env.WORKERS_SUBDOMAIN);
  const settings = await get(`workers/scripts/${worker}/settings`);
  const bindings = settings.bindings.filter(b => b.type === "d1");
  assert.ok(bindings.length === 1 && bindings[0].name === "DB" && bindings[0].id === uuid,
    "El Worker existente no corresponde a la instalación autorizada");
  const { deployments } = await get(`workers/scripts/${worker}/deployments`);
  const versions = deployments[0]?.versions;
  assert.ok(versions?.length === 1 && versions[0].percentage === 100, "Versión activa ambigua");
  const version = versions[0].version_id;
  assert.match(version, /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  if (requireTimeTravel) {
    assert.equal(info.version, "production", "D1 requiere almacenamiento compatible con Time Travel");
    const { bookmark } = await get(`d1/database/${uuid}/time_travel/bookmark`);
    assert.ok(typeof bookmark === "string" && /^[a-f0-9]{8}(-[a-f0-9]{8}){2}-[a-f0-9]{32}$/i.test(bookmark),
      "Time Travel no disponible");
    console.log("OK · Time Travel disponible", new Date().toISOString());
  }
  console.log(`OK · cuenta, subdominio, D1 y Worker ${version}`);
  return version;
}

export function checkSchema(query, expected, initial) {
  const rows = query("SELECT type, name, tbl_name, sql IS NULL AS implicit FROM sqlite_schema");
  const objects = rows.filter(({ type, name, tbl_name, implicit }) => {
    if (type === "table" && name === tbl_name && ["_cf_KV", "sqlite_sequence"].includes(name)) return false;
    if (type === "index" && implicit === 1 && name.startsWith(`sqlite_autoindex_${tbl_name}_`)) return false;
    return true;
  }).map(row => `${row.type}:${row.name}`).sort();
  if (initial) {
    assert.deepEqual(objects, [], "D1 no está vacía: objetos o historial previo");
    if (rows.some(row => row.name === "sqlite_sequence")) {
      assert.deepEqual(query("SELECT 1 FROM sqlite_sequence LIMIT 1"), [], "Secuencias previas");
    }
    return;
  }
  const tables = ["d1_migrations", "project_revisions", "projects", "revision_assets",
    "account", "rate_limit", "session", "user", "verification"];
  const oauth = expected.includes("0003_google.sql");
  const indexes = ["account_userId_idx", "rate_limit_key_unique", "session_token_unique", "session_userId_idx",
    "user_email_unique", "verification_identifier_idx", "projects_slug_unique", "projects_recent", "revision_state"];
  if (oauth) indexes.push("account_subject", "account_provider");
  assert.deepEqual(objects, [...tables.map(t => `table:${t}`), ...indexes.map(i => `index:${i}`)].sort(),
    "Esquema D1 incompleto o inesperado");
  assert.deepEqual(query("SELECT name FROM d1_migrations ORDER BY id").map(row => row.name), expected,
    "Historial D1 incompleto o inesperado");
  const status = query("PRAGMA table_info('user')").find(c => c.name === "status");
  if (!oauth) {
    assert.equal(status, undefined, "Migración parcial");
    return;
  }
  for (const [name, fields] of [["account_subject", ["provider_id", "account_id"]],
    ["account_provider", ["user_id", "provider_id"]]]) {
    assert.ok(query("PRAGMA index_list('account')").some(i => i.name === name && i.unique === 1 && !i.partial));
    assert.deepEqual(query(`PRAGMA index_info('${name}')`).map(i => i.name), fields);
  }
  assert.ok(status?.notnull === 1 && status.dflt_value === "'disabled'");
  assert.match(query("SELECT sql FROM sqlite_schema WHERE name='user'")[0].sql,
    /CHECK\s*\(\s*status\s+in\s*\('pending','active','disabled'\)\)/i);
}
