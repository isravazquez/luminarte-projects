import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { publicQuery } from "../src/db/public.ts";
import { local } from "./local.ts";

mkdirSync(".wrangler", { recursive: true });
const path = mkdtempSync(".wrangler/scale-");
try {
  for (let pass = 0; pass < 2; pass++) {
    execFileSync("wrangler", ["d1", "migrations", "apply", "DB", "--local", "--persist-to", path],
      { stdio: ["ignore", "inherit", "inherit"] });
  }
  await local(async db => {
    const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).first<number>("count(*)");
    assert.equal(await count("d1_migrations"), 4);
    assert.equal(await count("projects"), 0);
    const inserts = await db.batch([
      db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000)
        INSERT INTO projects SELECT printf('p%05d',i), printf('local-%05d',i), 1700000000+i, 1700000000+i FROM n`),
      db.prepare(`INSERT INTO project_revisions
        SELECT id, id, 'published', 'Propuesta '||slug, 'Referencia local', created_at, updated_at FROM projects`),
      db.prepare(`INSERT INTO revision_assets SELECT id, 'image', 0, '/image-1.svg' FROM project_revisions`),
    ]);
    for (const table of ["projects", "project_revisions", "revision_assets"]) assert.equal(await count(table), 5000);
    console.table(inserts.map(({ meta }) => ({
      changes: meta.changes, read: meta.rows_read, written: meta.rows_written, bytes: meta.size_after,
    })));
    assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
    async function probe(label: string, expected: number, query: string, params: unknown[] = []) {
      const result = await db.prepare(query).bind(...params).all();
      assert.equal(result.results.length, expected);
      const plan = await db.prepare(`EXPLAIN QUERY PLAN ${query}`).bind(...params).all<{detail: string}>();
      console.log(label, result.results.length, result.meta.rows_read, result.meta.rows_written,
        plan.results.map(r => r.detail).join("; "));
      return result.results;
    }
    const query = publicQuery(db, "local-02500").toSQL();
    await probe("slug", 1, query.sql, query.params);
    await probe("ausente", 0, "SELECT id FROM projects WHERE slug = ?", ["missing"]);
    await probe("contiene", 25, "SELECT slug FROM projects WHERE slug LIKE ? ORDER BY slug LIMIT 25", ["%049%"]);
    await probe("prefijo", 25, "SELECT slug FROM projects WHERE slug GLOB ? ORDER BY slug LIMIT 25", ["local-049*"]);
    const page = "SELECT id, updated_at FROM projects";
    const order = " ORDER BY updated_at DESC, id DESC LIMIT 25";
    await probe("inicio", 25, page + order);
    const deep = await probe("offset", 25, page + order + " OFFSET 4500");
    const cursor = await probe("cursor", 25, page + " WHERE (updated_at,id) < (?,?)" + order, [1700000501, "p00501"]);
    assert.deepEqual(deep, cursor);
  }, `${path}/v3`);
} finally {
  rmSync(path, { recursive: true, force: true });
}
