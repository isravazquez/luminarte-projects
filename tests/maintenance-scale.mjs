import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { seed, operators } from "./scale/seed.mjs";
import { png } from "./fixtures/media-7d/samples.mjs";

const root = resolve("src/lib/storage");
const modules = ["contracts", "maintenance", "quarantine"].map(name => {
  const path = resolve(root, name + ".ts");
  return { type: "ESModule", path, contents: stripTypeScriptTypes(readFileSync(path, "utf8")) };
});
const mf = new Miniflare(convertV4MiniflareOptions({
  modulesRoot: root, cf: false, r2Buckets: ["B"], d1Databases: ["DB"],
  compatibilityDate: "2026-12-10", compatibilityFlags: ["nodejs_compat"],
  outboundService: () => new Response(null, { status: 403 }),
  modules: [{ type: "ESModule", path: resolve(root, "benchmark.js"), contents: `
    import { reconcile } from "./maintenance.ts";
    export default { async fetch(request, { DB, B }) {
      const stats = { reads: 0, writes: 0, sql: 0, r2: {} };
      function count(result) {
        stats.sql++;
        stats.reads += result.meta.rows_read;
        stats.writes += result.meta.rows_written;
        return result;
      }
      function wrap(stmt) {
        return { stmt, bind: (...args) => wrap(stmt.bind(...args)),
          all: async () => count(await stmt.all()), run: async () => count(await stmt.run()),
          async first(field) {
            const row = count(await stmt.all()).results[0];
            return (field ? row?.[field] : row) ?? null;
          } };
      }
      const db = { prepare: sql => wrap(DB.prepare(sql)),
        batch: async statements => (await DB.batch(statements.map(s => s.stmt))).map(count) };
      const bucket = new Proxy(B, { get(target, method) {
        return (...args) => {
          stats.r2[method] = (stats.r2[method] || 0) + 1;
          return target[method](...args);
        };
      } });
      const { events, cursor, ...report } = await reconcile(db, bucket, { apply: true, task: await request.text() });
      return Response.json({ stats, report, issues: events.map(e => e.code) });
    } }
  ` }, ...modules],
}));
try {
  const db = await mf.getD1Database("DB"), bucket = await mf.getR2Bucket("B");
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
      .map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  async function measure(task) {
    const start = performance.now();
    const response = await mf.dispatchFetch("https://local.invalid/", { method: "POST", body: task });
    assert.equal(response.status, 200);
    const { stats, report, issues } = await response.json();
    console.log(task, stats, Math.round(performance.now() - start), "ms");
    assert.ok(!issues.includes("interrupted"));
    assert.ok(stats.reads < 500 && stats.sql + Object.values(stats.r2).reduce((a, b) => a + b, 0) <= 50);
    return report;
  }
  await seed(db, 0, 100, true);
  const op = randomUUID(), project = randomUUID();
  for (let slot = 0; slot < 8; slot++) {
    const id = randomUUID();
    await db.prepare(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,kind,
      original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,status,created_at,expires_at,updated_at)
      VALUES (?,?,?,?,?,'new','null',?,?,'image','test.png','image/png',?,?,'put',?,?,'expired',
        unixepoch()-900000,unixepoch()-800000,unixepoch()-800000)`)
      .bind(id, op, slot, operators[0], project, "a".repeat(64), id, png.length, "b".repeat(64),
        `pending/${id}`, `projects/${project}/${id}.png`).run();
    await bucket.put(`pending/${id}`, png, { httpMetadata: { contentType: "image/png" } });
  }
  assert.equal((await measure("receipts")).quarantined, 5);
  assert.equal((await measure("receipts")).quarantined, 3);
  assert.equal(await db.prepare("SELECT count(*) n FROM media_uploads").first("n"), 8);
  await measure("inventory");
  await seed(db, 100, 5000, true);
  await measure("inventory");
  await db.prepare("UPDATE media_gc SET first_unreferenced_at=unixepoch()-604801,next_check_at=unixepoch()-1").run();
  for (let i = 0; i < 4; i++) assert.equal((await measure("sweep")).deleted, 2);
  assert.equal((await measure("sweep")).deleted, 0);
  await measure("receipts");
  assert.equal((await measure("receipts")).purged, 0);
  assert.equal((await measure("receipts")).purged, 8);
  assert.equal(await db.prepare("SELECT count(*) n FROM media_uploads").first("n"), 0);
  assert.equal(await db.prepare("SELECT count(*) n FROM assets").first("n"), 50000);
} finally { await mf.dispose(); }
