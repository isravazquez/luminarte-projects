import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSchema, current, legacy, statements, upgradeBatch, upgradeStatements } from "../validation/upgrade.mjs";
import { recoveryPoint } from "../validation/time-travel.mjs";

export async function transition(db, id, send) {
  const run = (sql, ...params) => db.prepare(sql).bind(...params).run();
  const rows = async sql => (await db.prepare(sql).all()).results;
  await run("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
  for (const file of legacy) {
    await db.batch(statements(file).map(sql => db.prepare(sql)));
    await run("INSERT INTO d1_migrations(name) VALUES (?)", file);
  }
  for (const sql of readFileSync("experiments/cloudflare-poc/validation/examples.sql", "utf8").split(";")) {
    if (sql.trim()) await run(sql);
  }
  await run(`INSERT INTO user(id,name,email,role,status,email_verified)
    VALUES (?,'Test','synthetic.admin@gmail.com','admin','active',1)`, id);
  await run(`INSERT INTO account(id,user_id,provider_id,account_id,updated_at)
    VALUES (?,?,'google','10001',1)`, crypto.randomUUID(), id);
  const snapshot = async () => Promise.all(["user", "account", "projects", "project_revisions",
    "revision_assets", "d1_migrations"].map(t => rows(`SELECT * FROM ${t} ORDER BY rowid`)));
  const before = await snapshot();
  await assert.rejects(db.batch(statements(current[0]).map(sql => db.prepare(sql))), /already exists/);
  const prepare = () => upgradeBatch(db);
  const point = await recoveryPoint(rows, async () => ({ bookmark: "00000001-00000002-00000003-" + "a".repeat(32) }));
  const batch = upgradeStatements(point.state).map(sql => db.prepare(sql));
  await run("UPDATE account SET updated_at=updated_at+1");
  await assert.rejects(db.batch(batch), /CHECK/);
  await checkSchema(db, legacy);
  await run("UPDATE account SET updated_at=updated_at-1");
  await run("UPDATE project_revisions SET name='Proyecto real' WHERE id='ar-lit'");
  await assert.rejects(prepare(), /Origen incompatible/);
  await assert.rejects(db.batch(batch), /CHECK/);
  assert.equal(await db.prepare("SELECT name FROM project_revisions WHERE id='ar-lit'").first("name"), "Proyecto real");
  await run("UPDATE project_revisions SET name='AR · lit' WHERE id='ar-lit'");
  await run("UPDATE revision_assets SET storage_key='/unexpected' WHERE kind='video'");
  await assert.rejects(prepare(), /Origen incompatible/);
  await run("UPDATE revision_assets SET storage_key='/examples/test.mp4' WHERE kind='video'");
  await run("CREATE TABLE mock_mail(id INTEGER PRIMARY KEY)");
  await assert.rejects(prepare());
  await assert.rejects(db.batch(batch), /CHECK/);
  await run("DROP TABLE mock_mail");
  await run("UPDATE user SET status='disabled'");
  await assert.rejects(prepare(), /Origen incompatible/);
  await assert.rejects(db.batch(batch), /CHECK/);
  await run("UPDATE user SET status='active'");
  await assert.rejects(db.batch([...batch, db.prepare("DELETE FROM account")]), /permanent_link/);
  await checkSchema(db, legacy);
  assert.deepEqual(await snapshot(), before);
  await db.batch(batch);
  await checkSchema(db, current);
  await assert.rejects(prepare());
  const after = await snapshot();
  assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
  assert.deepEqual(after[5].slice(0, 3), before[5]);
  for (const table of ["projects", "project_revisions", "revision_assets", "assets", "media_uploads",
    "project_events", "revision_options", "media_gc", "session"]) {
    assert.equal(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first("n"), 0, table);
  }
  for (const slug of ["ar-lit", "ar-plain"]) {
    const response = await send(`/preview/${slug}`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  console.log("OK · esquema equivalente, cero proyectos y medios, enlaces experimentales retirados");
}
