import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { seed, slug } from "./scale/seed.mjs";
import { publishedQuery } from "../src/lib/content/d1.ts";
import { deliveryQuery } from "../src/lib/storage/delivery.ts";

// El adaptador local informa filas, no CPU facturada de Cloudflare.
const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, cf: false,
  script: "export default {fetch(){return new Response()}}", d1Databases: ["DB"],
  outboundService: () => new Response(null, { status: 403 }) }));
try {
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
      .map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  let start = 0;
  for (const n of [100, 5000]) {
    await seed(db, start, n, true);
    start = n;
    const target = slug(n - 1);
    const query = publishedQuery(db, target);
    const { sql, params } = query.toSQL();
    const html = await db.prepare(sql).bind(...params).all();
    const rows = await query.all();
    assert.equal(rows.length, 8);
    assert.equal(rows.filter(r => r.kind === "image").length, 6);
    const project = await db.prepare("SELECT id FROM projects WHERE slug=?").bind(target).first("id");
    const timings = [], reads = [];
    for (let round = 0; round < 8; round++) {
      for (const { assetId } of rows) {
        const t = performance.now();
        const result = await deliveryQuery(db, target, assetId, false).all();
        timings.push(performance.now() - t);
        assert.equal(result.results.length, 1);
        assert.equal(result.meta.rows_written, 0);
        reads.push(result.meta.rows_read);
      }
    }
    const id = rows[0].assetId;
    const foreign = await deliveryQuery(db, slug(n - 2), id, false).all();
    assert.equal(foreign.results.length, 0);
    const privateRead = await deliveryQuery(db, project, id, true).all();
    assert.equal(privateRead.results.length, 1);
    const plan = await deliveryQuery({ prepare: sql => db.prepare("EXPLAIN QUERY PLAN " + sql) }, target, id, false).all();
    assert.ok(plan.results.every(row => !row.detail.startsWith("SCAN ")));
    if (n === 5000) console.log(plan.results.map(row => row.detail));
    timings.sort((a, b) => a - b);
    console.log({ projects: n, html: html.meta.rows_read, media: [Math.min(...reads), Math.max(...reads)],
      privateWithoutSession: privateRead.meta.rows_read, wrongProject: foreign.meta.rows_read,
      p50: timings[32], p95: timings[60] });
  }
} finally { await mf.dispose(); }
