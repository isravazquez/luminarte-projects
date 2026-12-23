import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { checkSchema, checkTarget } from "./preflight.mjs";

const mode = process.argv[2];
assert.ok(["--local", "--remote"].includes(mode) && process.argv.length === 4);
const remote = mode === "--remote";
const phase = process.argv[3];
assert.ok((remote ? ["preflight", "apply"] : ["initialize", "verify"]).includes(phase));
const initial = remote ? process.env.INITIALIZE_D1 === "true" : phase === "initialize";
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
  const results = JSON.parse(wrangler("execute", ...target, "--command", command, "--json"));
  assert.ok(Array.isArray(results) && results.length === 1);
  const [result] = results;
  assert.equal(result.success, true);
  assert.ok(Array.isArray(result.results));
  return result.results;
}
if (remote) {
  const env = process.env;
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_REPOSITORY, "isravazquez/luminarte-projects");
  assert.equal(env.GITHUB_REF, "refs/heads/refactor/cloudflare");
  await checkTarget(config, env);
}
if (initial) {
  checkSchema(query, expected, true);
  console.log("OK · D1 vacía sin historial");
  if (phase === "preflight") {
    const { bookmark } = JSON.parse(wrangler("time-travel", "info", "DB", "--json"));
    assert.match(bookmark, /^[a-zA-Z0-9_-]+$/);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `D1 antes de inicializar: \`${bookmark}\` (UTC ${new Date().toISOString()})\n`);
    appendFileSync(process.env.GITHUB_OUTPUT, `ready=${process.env.GITHUB_SHA}\n`);
    process.exit(0);
  }
  if (remote) assert.ok(process.env.GITHUB_SHA && process.env.PREFLIGHT_SHA === process.env.GITHUB_SHA);
  console.log(wrangler("migrations", "apply", ...target));
  checkSchema(query, expected, false);
  assert.deepEqual(query("SELECT 1 FROM projects LIMIT 1"), []);
  console.log(wrangler("execute", ...target, "--file", resolve("validation/examples.sql")));
} else {
  checkSchema(query, expected, false);
}
const [{ users, authorized, accounts }] = query(`SELECT COUNT(*) AS users,
  COUNT(CASE WHEN role='employee' AND email_verified=1 AND id NOT LIKE 'synthetic-%' THEN 1 END) AS authorized,
  (SELECT COUNT(*) FROM account) AS accounts FROM user`);
assert.ok(users <= 1 && users === authorized && accounts === users, "Identidad de validación inesperada");
if (initial) assert.equal(users, 0);
assert.deepEqual(query("PRAGMA foreign_key_check"), []);
assert.deepEqual(query("SELECT slug FROM projects ORDER BY slug").map(r => r.slug), ["ar-lit", "ar-plain"]);
assert.deepEqual(query(`SELECT a.storage_key FROM revision_assets a JOIN project_revisions r
  ON r.id=a.revision_id WHERE r.state='published' ORDER BY a.storage_key`).map(r => r.storage_key),
  ["/examples/lit.glb", "/examples/plain.glb", "/examples/test.mp4"]);
console.log("OK · esquema, historial y referencias D1");
if (phase === "apply") await checkTarget(config, process.env);
