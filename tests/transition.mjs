import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { legacy, rehearse, requireEmpty } from "../validation/identity.mjs";

export async function transition(db, id) {
  const source = new DatabaseSync(":memory:");
  const query = sql => source.prepare(sql).all();
  const copy = () => rehearse(query, db);
  const run = sql => db.prepare(sql).run();
  try {
    await assert.rejects(requireEmpty(db), /no vacío/);
    source.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY, name TEXT UNIQUE)");
    for (const file of legacy) {
      source.exec(readFileSync(`experiments/cloudflare-poc/migrations/${file}`, "utf8"));
      source.prepare("INSERT INTO d1_migrations(name) VALUES (?)").run(file);
    }
    source.exec("DROP TABLE mock_mail"); // staging/prepare.mjs excluye esta tabla de laboratorio.
    await assert.rejects(copy, /administrador/);
    source.prepare(`INSERT INTO user(id,name,email,role,status,email_verified)
      VALUES (?,'Test','synthetic.admin@gmail.com','admin','active',1)`).run(id);
    await assert.rejects(copy, /administrador/);
    source.prepare(`INSERT INTO account(id,user_id,provider_id,account_id,updated_at)
      VALUES (?,?,'google','10001',1)`).run(crypto.randomUUID(), id);
    source.prepare(`INSERT INTO session(id,user_id,token,expires_at,updated_at)
      VALUES (?,?,?,1,1)`).run(crypto.randomUUID(), id, crypto.randomUUID());
    for (const change of [
      "UPDATE user SET status='disabled'", "UPDATE user SET email_verified=0",
      "UPDATE account SET account_id=''", "UPDATE account SET access_token='synthetic'",
      "UPDATE account SET password='synthetic'",
      "INSERT INTO user(id,name,email,role,status) VALUES ('other','Other','other@gmail.com','admin','active')",
      "UPDATE d1_migrations SET name='unexpected' WHERE id=1",
    ]) {
      source.exec(`SAVEPOINT invalid; ${change}`);
      await assert.rejects(copy);
      source.exec("ROLLBACK TO invalid; RELEASE invalid");
    }
    assert.throws(() => source.exec(`INSERT INTO account(id,user_id,provider_id,account_id,updated_at)
      SELECT 'other',id,'google','10001',1 FROM user`), /UNIQUE/);
    await run("UPDATE d1_migrations SET name='wrong' WHERE id=1");
    await assert.rejects(copy);
    await run("UPDATE d1_migrations SET name='0000_initial.sql' WHERE id=1");
    await run("CREATE TABLE mock_mail(id INTEGER PRIMARY KEY)");
    await assert.rejects(copy);
    await run("DROP TABLE mock_mail");
    // Fallo entre usuario y cuenta sin modificar el esquema comprobado.
    const interrupted = {
      prepare: sql => sql.startsWith("INSERT INTO account")
        ? { bind: () => db.prepare("INSERT INTO editorial_guard VALUES ('access')") }
        : db.prepare(sql),
      batch: statements => db.batch(statements),
    };
    await assert.rejects(rehearse(query, interrupted), /editorial:access/);
    assert.equal(await db.prepare("SELECT count(*) n FROM user").first("n"), 0);
    assert.equal(await copy(), "copied");
    assert.equal(await copy(), "unchanged");
    assert.equal(await db.prepare("SELECT count(*) n FROM session").first("n"), 0);
    await assert.rejects(run("UPDATE user SET role='employee'"), /last_admin/);
    for (const change of ["UPDATE account SET account_id='other'", "UPDATE user SET id='other'"]) {
      source.exec(`SAVEPOINT conflict; PRAGMA defer_foreign_keys=ON; ${change}`);
      if (change.includes("user SET")) source.exec("UPDATE account SET user_id='other'; UPDATE session SET user_id='other'");
      await assert.rejects(copy, /incompatible/);
      source.exec("ROLLBACK TO conflict; RELEASE conflict");
    }
    assert.equal(query("SELECT count(*) n FROM session")[0].n, 1);
    assert.equal(await copy(), "unchanged");
  } finally {
    source.close();
  }
}
