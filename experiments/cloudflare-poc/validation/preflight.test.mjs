import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { checkSchema, checkTarget } from "./preflight.mjs";

const uuid = "bdefdd6b-bce5-4d08-b49c-b429d783aec0";
const env = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "offline",
  D1_DATABASE_ID: uuid, WORKERS_SUBDOMAIN: "offline", INITIALIZE_D1: "false" };
const config = { name: "luminarte-projects", vars: { VALIDATION_ORIGIN: "https://luminarte-projects.offline.workers.dev" },
  d1_databases: [{ binding: "DB", database_id: uuid, database_name: "luminarte-projects-db" }] };
const ok = result => Response.json({ success: true, result, errors: [] });
const missing = (status = 404, code = 10007) => Response.json({ success: false, errors: [{ code }] }, { status });
const existing = () => ok({ bindings: [{ type: "d1", name: "DB", id: uuid }] });
const mock = (settings, db = { uuid, name: "luminarte-projects-db" }, subdomain = "offline", percentage = 100) => (url, options) => {
  assert.equal(options.method ?? "GET", "GET");
  const base = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/`;
  if (url === `${base}d1/database/${uuid}`) return ok(db);
  if (url === `${base}workers/subdomain`) return ok({ subdomain });
  if (url === `${base}workers/scripts/luminarte-projects/deployments`) {
    return ok({ deployments: [{ versions: [{ percentage, version_id: uuid }] }] });
  }
  assert.equal(url, `${base}workers/scripts/luminarte-projects/settings`);
  return settings();
};

test("existing Worker only, single active version, account and D1 identity", async () => {
  assert.equal(await checkTarget(config, env, mock(existing)), uuid);
  await assert.rejects(checkTarget(config, { ...env, INITIALIZE_D1: "true" }, mock(missing)));
  await assert.rejects(checkTarget(config, env, mock(missing)));
  await assert.rejects(checkTarget(config, env, mock(() => ok({ bindings: [] }))));
  await assert.rejects(checkTarget(config, env, mock(existing, undefined, "offline", 50)));
  await assert.rejects(checkTarget(config, env, mock(missing, { uuid, name: "other" })));
  await assert.rejects(checkTarget(config, env, mock(missing, { uuid: "other", name: "luminarte-projects-db" })));
  await assert.rejects(checkTarget(config, env, mock(missing, undefined, "other")));
  await assert.rejects(checkTarget(config, { ...env, D1_DATABASE_ID: "other" }, mock(missing)));
  await assert.rejects(checkTarget(config, { ...env, INITIALIZE_D1: "" }, mock(missing)));
});

test("fail closed on permission, network and ambiguous responses", async () => {
  for (const response of [() => missing(403), () => missing(404, 999), () => missing(500),
    () => new Response("invalid"), () => Response.json({}), () => { throw Error("offline"); }]) {
    await assert.rejects(checkTarget(config, env, mock(response)));
  }
});

test("Time Travel exige GET válido y no revela el bookmark en mensajes ni errores", async t => {
  const log = t.mock.method(console, "log", () => {});
  const value = [8, 8, 8, 32].map(n => crypto.randomUUID().replaceAll("-", "").slice(0, n)).join("-");
  const check = (reply, version = "production") => {
    const other = mock(existing, { uuid, name: "luminarte-projects-db", version });
    return checkTarget(config, env, (url, options) => {
      if (!url.endsWith(`/d1/database/${uuid}/time_travel/bookmark`)) return other(url, options);
      assert.equal(options.method ?? "GET", "GET");
      return reply;
    }, { requireTimeTravel: true });
  };
  assert.equal(await check(ok({ bookmark: value })), uuid);
  await assert.rejects(check(ok({ bookmark: value }), "alpha"));
  for (const reply of [missing(403), ok({}), ok({ bookmark: value + "!" }), new Response(value)]) {
    await assert.rejects(check(reply), error => !error.stack.includes(value));
  }
  assert.ok(log.mock.calls.every(call => !call.arguments.join(" ").includes(value)));
});

test("only known internal objects; reject even empty history and partial installations", () => {
  const db = new DatabaseSync(":memory:");
  const query = sql => db.prepare(sql).all();
  const check = () => checkSchema(query, [], true);
  check();
  db.exec("CREATE TABLE _cf_KV(key TEXT PRIMARY KEY, value BLOB)");
  check();
  for (const sql of ["CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT)",
    "CREATE TABLE _cf_fake(id)", "CREATE VIEW v AS SELECT 1", "CREATE INDEX idx ON _cf_KV(value)",
    "CREATE TRIGGER t AFTER INSERT ON _cf_KV BEGIN SELECT 1; END"]) {
    db.exec(`SAVEPOINT fixture; ${sql}`);
    assert.throws(check, /D1 no está vacía/);
    assert.throws(() => checkSchema(query, [], false), /Esquema/);
    db.exec("ROLLBACK TO fixture; RELEASE fixture");
  }
  db.close();
});

test("Google migration and exact ordered history are mandatory for updates", () => {
  const db = new DatabaseSync(":memory:");
  const expected = ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"];
  const verify = () => checkSchema(sql => db.prepare(sql).all(), expected, false);
  db.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)");
  for (const name of expected) db.exec(readFileSync(`migrations/${name}`, "utf8"));
  db.exec("DROP TABLE mock_mail");
  assert.throws(verify, /Historial/);
  const insert = db.prepare("INSERT INTO d1_migrations(name) VALUES (?)");
  insert.run(expected[0]);
  assert.throws(verify, /Historial/);
  insert.run(expected[1]);
  assert.throws(verify, /Historial/);
  insert.run(expected[2]);
  verify();
  insert.run("unexpected.sql");
  assert.throws(verify, /Historial/);
  db.close();
});

test("upgrade from validation D1 preserves proposals and limits bootstrap to one pending admin", () => {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0000_baseline", "0001_auth"]) db.exec(readFileSync(`migrations/${name}.sql`, "utf8"));
  db.exec("DROP TABLE mock_mail");
  db.exec(readFileSync("validation/examples.sql", "utf8"));
  db.exec("INSERT INTO rate_limit VALUES('1','a',1,1),('2','b',1,1)");
  const snapshot = () => ["projects", "project_revisions", "revision_assets", "rate_limit"]
    .map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const before = snapshot();
  db.exec(readFileSync("migrations/0003_google.sql", "utf8"));
  assert.deepEqual(snapshot(), before);
  const bootstrap = db.prepare(readFileSync("validation/bootstrap.sql", "utf8"));
  const id = crypto.randomUUID();
  const result = bootstrap.get({ "?1": id });
  assert.deepEqual({ ...result }, { role: "admin", status: "pending", email_verified: 0 });
  assert.equal(bootstrap.get({ "?1": crypto.randomUUID() }), undefined);
  assert.equal(db.prepare("SELECT id FROM user").get().id, id);
  assert.throws(() => db.exec("UPDATE user SET status='unexpected'"), /CHECK/);
  for (const table of ["account", "session"]) assert.equal(db.prepare(`SELECT * FROM ${table}`).get(), undefined);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  db.close();
});
