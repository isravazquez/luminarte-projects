import assert from "node:assert/strict";
import { syntheticActor } from "../actors.mjs";
import { local } from "../scale/local.mjs";
import { fixtures } from "../scale/proposals.mjs";

// Exclusivamente para una D1 local recién migrada, antes de arrancar Astro/Wrangler.
const source = await fetch("http://127.0.0.1:4319/api/projects", { redirect: "error" });
assert.ok(source.ok, `Servidor de fixtures: HTTP ${source.status}`);
await local(".wrangler/state", async (db, bucket) => {
  assert.ok(bucket, "Se necesita R2 local");
  assert.equal(await db.prepare("SELECT EXISTS(SELECT 1 FROM user) OR EXISTS(SELECT 1 FROM projects) AS used")
    .first("used"), 0, "Se necesita una D1 local vacía");
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO user(id,name,email,status,role)
    VALUES (?,'Fixtures','fixtures@example.invalid','active','employee')`).bind(id).run();
  const actor = await syntheticActor(db, id);
  try {
    const reads = await fixtures(db, actor, bucket);
    console.log("OK · nueve publicaciones equivalentes con borradores privados", reads);
  } finally {
    await db.prepare("DELETE FROM session WHERE id=?").bind(actor.sessionId).run();
  }
});
