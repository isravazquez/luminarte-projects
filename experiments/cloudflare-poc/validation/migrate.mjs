import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkSchema, checkTarget } from "./preflight.mjs";
import { checkHistory, select } from "./release.mjs";

const mode = process.argv[2];
assert.ok(["--local", "--remote"].includes(mode) && process.argv.length === 4);
const remote = mode === "--remote";
const phase = process.argv[3];
assert.ok((remote ? ["preflight", "migrate", "publish"] : ["initialize", "verify"]).includes(phase));
const initial = !remote && phase === "initialize";
const root = resolve(".wrangler/validation-build");
const file = `${root}/dist/server/wrangler.json`;
const config = JSON.parse(readFileSync(file, "utf8"));
const [db] = config.d1_databases;
assert.equal(config.name, "luminarte-projects");
assert.equal(db.database_name, "luminarte-projects-db");
assert.equal(resolve(root, "dist/server", db.migrations_dir), `${root}/migrations`);
const checksums = {
  "0000_baseline.sql": "dc3a2fec5f1c5d90bc85036a66a3254f6d37733b1353dca561d4e6a77f9146f0",
  "0001_auth.sql": "64f3bfe08823905131ffabdd1479a7a93b574cf8659fa091fafec46f1078a122",
  "0003_google.sql": "e180d81b6b11bbf9829e1acc9b1e12f985246eb233d18ce9af7a838b3695e89e",
};
const expected = Object.keys(checksums);
assert.deepEqual(readdirSync(`${root}/migrations`).sort(), expected);
for (const [name, checksum] of Object.entries(checksums)) {
  assert.equal(createHash("sha256").update(readFileSync(`${root}/migrations/${name}`)).digest("hex"), checksum);
}

function d1(configPath, ...args) {
  try {
    return execFileSync(resolve("node_modules/.bin/wrangler"), ["d1", ...args, "--config", configPath],
      { encoding: "utf8", stdio: ["ignore", "pipe", remote ? "pipe" : "inherit"] });
  } catch {
    throw new Error(`Fallo D1 (${args[0]}). Inspeccionar el estado antes de reintentar.`);
  }
}
const wrangler = (...args) => d1(file, ...args);
const target = ["DB", mode, ...(remote ? [] : ["--persist-to", `${root}/test-db`])];
function query(command) {
  const results = JSON.parse(wrangler("execute", ...target, "--command", command, "--json"));
  assert.ok(Array.isArray(results) && results.length === 1);
  const [result] = results;
  assert.equal(result.success, true);
  assert.ok(Array.isArray(result.results));
  return result.results;
}
function inspect(action) {
  const history = query("SELECT name FROM d1_migrations ORDER BY id").map(row => row.name);
  const before = checkHistory(action, history, expected);
  checkSchema(query, history, false);
  assert.equal(query("PRAGMA foreign_key_check").length, 0);
  assert.deepEqual(query("PRAGMA quick_check").map(row => row.quick_check), ["ok"]);
  assert.deepEqual(query("SELECT slug FROM projects ORDER BY slug").map(r => r.slug), ["ar-lit", "ar-plain"]);
  assert.deepEqual(query(`SELECT p.slug, a.storage_key FROM revision_assets a JOIN project_revisions r
    ON r.id=a.revision_id JOIN projects p ON p.id=r.project_id WHERE r.state='published' ORDER BY a.storage_key`)
    .map(r => `${r.slug}:${r.storage_key}`), ["ar-lit:/examples/lit.glb", "ar-plain:/examples/plain.glb", "ar-lit:/examples/test.mp4"]);
  const [counts] = query(`SELECT (SELECT COUNT(*) FROM project_revisions) revisions,
    (SELECT COUNT(*) FROM revision_assets) assets, (SELECT COUNT(*) FROM rate_limit) limits,
    (SELECT COUNT(*) FROM user) users, (SELECT COUNT(*) FROM account) accounts,
    (SELECT COUNT(*) FROM session) sessions, (SELECT COUNT(*) FROM verification) verifications`);
  assert.ok(counts.revisions === 2 && counts.assets === 3);
  if (before || action === "after-migration" || action === "deploy" || initial) {
    assert.ok([counts.users, counts.accounts, counts.sessions, counts.verifications].every(n => n === 0),
      "La transición inicial requiere identidad y sesiones vacías");
  } else {
    const [{ authorized, linked, pending }] = query(`SELECT
      COUNT(CASE WHEN role='admin' AND email='luminarte.mx@gmail.com' AND length(id)=36 AND
        ((status='pending' AND email_verified=0) OR (status IN ('active','disabled') AND email_verified=1)) THEN 1 END) AS authorized,
      COUNT(CASE WHEN status='pending' THEN 1 END) AS pending,
      (SELECT COUNT(*) FROM account WHERE provider_id='google' AND length(account_id)>0 AND password IS NULL
        AND access_token IS NULL AND refresh_token IS NULL AND id_token IS NULL) AS linked FROM user`);
    assert.ok(counts.users <= 1 && counts.users === authorized && counts.accounts === linked &&
      counts.accounts + pending === counts.users, "Identidad de validación inesperada");
    if (!linked || action === "recover") assert.equal(counts.sessions, 0, "Revocar sesiones antes de recuperar");
  }
  console.log("OK · esquema, historial, integridad y referencias D1", counts);
  return counts;
}

// En remoto Wrangler solo puede descubrir 0003. No copiar baseline, auth, ejemplos ni multimedia.
function applyGoogle() {
  const dir = mkdtempSync(`${root}/google-only-`);
  try {
    const name = expected.at(-1);
    const isolated = `${dir}/wrangler.json`;
    const sql = `${dir}/migrations`;
    mkdirSync(sql);
    writeFileSync(isolated, JSON.stringify({ name: config.name, compatibility_date: config.compatibility_date,
      d1_databases: [{ binding: "DB", database_id: db.database_id, database_name: db.database_name, migrations_dir: "migrations" }] }));
    copyFileSync(`${root}/migrations/${name}`, `${sql}/${name}`);
    assert.deepEqual(readdirSync(sql), ["0003_google.sql"]);
    assert.equal(createHash("sha256").update(readFileSync(`${sql}/${name}`)).digest("hex"), checksums[name]);
    d1(isolated, "migrations", "apply", "DB", "--remote", "--force");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (remote) {
  const { action, version } = select(process.env);
  assert.equal(action, process.env.RELEASE_ACTION);
  assert.ok(phase === "preflight" || (phase === "migrate" && action === "migrate") ||
    (phase === "publish" && ["deploy", "recover"].includes(action)));
  const verifyVersion = async () => assert.equal(await checkTarget(config, process.env), version, "Cambió el Worker activo");
  await verifyVersion();
  const counts = inspect(action);
  if (phase === "migrate") {
    const { bookmark } = JSON.parse(wrangler("time-travel", "info", "DB", "--json"));
    assert.ok(typeof bookmark === "string" && /^[a-zA-Z0-9_-]+$/.test(bookmark), "Bookmark no disponible");
    console.log("Time Travel disponible", new Date().toISOString(), "SHA-256", createHash("sha256").update(bookmark).digest("hex"));
    await verifyVersion();
    applyGoogle();
    assert.deepEqual(inspect("after-migration"), counts);
    await verifyVersion();
  }
  if (phase === "publish") {
    if (action === "recover") {
      const previous = JSON.parse(readFileSync(".wrangler/legacy-build/dist/server/wrangler.json", "utf8"));
      assert.equal(await checkTarget(previous, process.env), version);
    } else {
      assert.ok(config.vars.GOOGLE_CLIENT_ID === process.env.GOOGLE_CLIENT_ID &&
        config.vars.GOOGLE_CLIENT_ID !== "offline.apps.googleusercontent.com");
      assert.equal(config.observability.redact_query_string, true);
      await verifyVersion();
    }
  }
} else {
  if (initial) {
    checkSchema(query, expected, true);
    wrangler("migrations", "apply", ...target);
    checkSchema(query, expected, false);
    assert.deepEqual(query("SELECT 1 FROM projects LIMIT 1"), []);
    wrangler("execute", ...target, "--file", resolve("validation/examples.sql"));
  }
  inspect("local");
}
