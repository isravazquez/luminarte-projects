import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const mode = process.argv[2];
assert.ok(["--local", "--remote"].includes(mode));
const remote = mode === "--remote";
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
};
const expected = Object.keys(checksums);
assert.deepEqual(readdirSync(`${root}/migrations`).sort(), expected);
for (const [name, checksum] of Object.entries(checksums)) {
  assert.equal(createHash("sha256").update(readFileSync(`${root}/migrations/${name}`)).digest("hex"), checksum);
}

const wrangler = (...args) => execFileSync(resolve("node_modules/.bin/wrangler"),
  ["d1", ...args, "--config", file], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const target = ["DB", mode, ...(remote ? [] : ["--persist-to", `${root}/test-db`])];
function query(command) {
  const [result] = JSON.parse(wrangler("execute", ...target, "--command", command, "--json"));
  assert.equal(result.success, true);
  return result.results;
}
if (remote) {
  const env = process.env;
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_REPOSITORY, "isravazquez/luminarte-projects");
  assert.equal(env.GITHUB_REF, "refs/heads/refactor/cloudflare");
  assert.match(env.CLOUDFLARE_ACCOUNT_ID, /^[a-f0-9]{32}$/);
  assert.ok(env.CLOUDFLARE_API_TOKEN);
  assert.equal(db.database_id, env.D1_DATABASE_ID);
  assert.match(config.vars.VALIDATION_ORIGIN, /^https:\/\/luminarte-projects\.[a-z0-9-]+\.workers\.dev$/);
  const databases = JSON.parse(wrangler("list", "--json"));
  assert.ok(databases.some(item => item.uuid === db.database_id && item.name === db.database_name),
    "La base y el UUID no coinciden en la cuenta autorizada");
}
const tables = query("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'")
  .map(row => row.name);
const history = () => query("SELECT name FROM d1_migrations ORDER BY id").map(row => row.name);
const applied = tables.includes("d1_migrations") ? history() : [];
assert.deepEqual(applied, expected.slice(0, applied.length), "Historial D1 inesperado");
const schema = applied.length ? ["project_revisions", "projects", "revision_assets"] : [];
if (applied.includes("0001_auth.sql")) schema.push("account", "rate_limit", "session", "user", "verification");
assert.deepEqual(tables.filter(t => t !== "d1_migrations").sort(), schema.sort(), "Esquema no previsto");

const empty = !applied.length || !query("SELECT id FROM projects LIMIT 1").length;
if (applied.length !== expected.length || empty) {
  if (remote) {
    assert.equal(process.env.INITIALIZE_D1, "true", "Inicialización D1 no autorizada");
    const { bookmark } = JSON.parse(wrangler("time-travel", "info", "DB", "--json"));
    assert.ok(bookmark);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `D1 antes de inicializar: \`${bookmark}\` (UTC ${new Date().toISOString()})\n`);
  }
  if (applied.length !== expected.length) console.log(wrangler("migrations", "apply", ...target));
  if (empty) console.log(wrangler("execute", ...target, "--file", resolve("validation/examples.sql")));
}
assert.deepEqual(history(), expected);
const [{ users, authorized, accounts }] = query(`SELECT COUNT(*) AS users,
  COUNT(CASE WHEN role='employee' AND email_verified=1 AND id NOT LIKE 'synthetic-%' THEN 1 END) AS authorized,
  (SELECT COUNT(*) FROM account) AS accounts FROM user`);
assert.ok(users <= 1 && users === authorized && accounts === users, "Identidad de validación inesperada");
assert.deepEqual(query("PRAGMA foreign_key_check"), []);
assert.deepEqual(query("SELECT slug FROM projects ORDER BY slug").map(r => r.slug), ["ar-lit", "ar-plain"]);
assert.deepEqual(query(`SELECT a.storage_key FROM revision_assets a JOIN project_revisions r
  ON r.id=a.revision_id WHERE r.state='published' ORDER BY a.storage_key`).map(r => r.storage_key),
  ["/examples/lit.glb", "/examples/plain.glb", "/examples/test.mp4"]);
console.log("OK · esquema, historial y referencias D1");
