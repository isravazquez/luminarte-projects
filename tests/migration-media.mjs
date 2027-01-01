import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { local } from "./scale/local.mjs";
import { seed } from "./scale/seed.mjs";
import { syntheticActor } from "./actors.mjs";
import { editProject } from "../src/lib/db/editorial.ts";

mkdirSync(".wrangler", { recursive: true });
mkdirSync("dist/client", { recursive: true });
const root = mkdtempSync(resolve(".wrangler/upgrade-"));
try {
  await local(root, async db => {
    const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
    const query = async sql => (await db.prepare(sql).all()).results;
    const migration = name => readFileSync(`migrations/${name}`, "utf8")
      .split("--> statement-breakpoint").map(sql => sql.trim()).filter(Boolean).map(sql => db.prepare(sql));
    for (const file of readdirSync("migrations").filter(f => /^000[0-4].*sql$/.test(f)).sort()) {
      await db.batch(migration(file));
    }
    if (process.argv.includes("--scale")) {
      await seed(db, 0, 5000, true, true);
      const initial = (await run("SELECT 1")).meta.size_after;
      const start = performance.now();
      const results = await db.batch(migration("0005_media_uploads.sql"));
      console.log("0004 → 0005 · 5000 proyectos", { initial, ms: performance.now() - start,
        final: (await run("SELECT 1")).meta.size_after, peak: Math.max(...results.map(r => r.meta.size_after)),
        reads: results.reduce((n, r) => n + r.meta.rows_read, 0), writes: results.reduce((n, r) => n + r.meta.rows_written, 0) });
      assert.deepEqual(await query("PRAGMA foreign_key_check"), []);
      assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
      for (const [table, n] of [["assets", 50000], ["revision_assets", 160000], ["revision_options", 20000]]) {
        assert.equal(await db.prepare(`SELECT count(*) AS n FROM ${table}`).first("n"), n);
      }
      return;
    }
    const user = crypto.randomUUID();
    await run("INSERT INTO user(id,name,email,status,role) VALUES (?,'Test','test@example.invalid','active','admin')", user);
    const actor = await syntheticActor(db, user);
    const projectId = crypto.randomUUID();
    await run("INSERT INTO projects(id,slug,created_by,updated_by) VALUES (?,'galeria',?,?)", projectId, user, user);
    const media = [];
    for (let i = 0; i < 30; i++) {
      const id = crypto.randomUUID();
      await run(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,mime_type,
        size_bytes,sha256,status,uploaded_by) VALUES (?,?,'image',?,?,'test.png','image/png',12,?,'ready',?)`,
        id, projectId, id, id, i.toString(16).padStart(64, "0"), user);
      media.push({ assetId: id, kind: "image", position: i, altText: null });
    }
    const rich = JSON.stringify({ version: 1, lines: [] });
    for (let n = 1; n <= 3; n++) {
      const revision = crypto.randomUUID();
      await run(`INSERT INTO project_revisions(id,project_id,revision_number,name,created_by,updated_by)
        VALUES (?,?,?,'Galería',?,?)`, revision, projectId, n, user, user);
      await db.batch(media.map(f => db.prepare(`INSERT INTO revision_assets VALUES (?,?,?,'image',?,NULL)`)
        .bind(revision, projectId, f.assetId, f.position)));
      await run("INSERT INTO revision_options VALUES (?,?,?,'off')", revision, rich, media[2].assetId);
      if (n < 3) await run(`UPDATE project_revisions SET state='published',published_by=?,published_at=unixepoch()
        WHERE id=?`, user, revision);
      if (n === 1) await run("UPDATE project_revisions SET state='historical' WHERE id=?", revision);
    }
    await run("UPDATE projects SET archived_at=unixepoch() WHERE id=?", projectId);
    const objects = () => query(`SELECT name,type,sql FROM sqlite_schema WHERE sql IS NOT NULL
      AND name NOT LIKE 'sqlite_%' ORDER BY name`);
    const before = await objects();
    const snapshot = async () => {
      const data = {};
      for (const { name } of before.filter(row => row.type === "table")) {
        const columns = name === "revision_assets" ? "revision_id,project_id,asset_id,kind,position,alt_text" : "*";
        data[name] = await query(`SELECT ${columns} FROM "${name}" ORDER BY rowid`);
      }
      return data;
    };
    const data = await snapshot();
    const steps = migration("0005_media_uploads.sql");
    const size = async () => (await run("SELECT 1")).meta.size_after;
    const initial = await size();
    await assert.rejects(db.batch([...steps, db.prepare("INSERT INTO editorial_guard VALUES ('conflict')")]),
      /editorial:conflict/);
    assert.deepEqual(await objects(), before);
    assert.deepEqual(await snapshot(), data);
    const results = await db.batch(steps);
    const after = await objects();
    for (const obj of before) {
      const next = after.find(row => row.type === obj.type && row.name === obj.name);
      assert.ok(next, obj.name);
      if (!["assets", "revision_assets", "media_update"].includes(obj.name)) assert.equal(next.sql, obj.sql);
    }
    assert.deepEqual(await snapshot(), data);
    assert.deepEqual(await query("SELECT 1 FROM revision_assets WHERE model_asset_id IS NOT NULL"), []);
    assert.deepEqual(await query("PRAGMA foreign_key_check"), []);
    assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
    console.log("0004 → 0005 · rollback, filas, índices, triggers y FK OK", { initial, final: await size(),
      peak: Math.max(...results.map(r => r.meta.size_after)),
      reads: results.reduce((n, r) => n + r.meta.rows_read, 0), writes: results.reduce((n, r) => n + r.meta.rows_written, 0) });
    const commercial = migration("0006_commercial_limits.sql");
    await assert.rejects(db.batch([...commercial, db.prepare("INSERT INTO editorial_guard VALUES ('conflict')")]),
      /editorial:conflict/);
    assert.deepEqual(await objects(), after);
    assert.deepEqual(await snapshot(), data);
    await db.batch(commercial);
    assert.deepEqual(await snapshot(), data);
    const updated = await objects();
    assert.deepEqual(updated.map(o => o.name), after.map(o => o.name));
    for (const obj of after) if (!["assets", "media_uploads"].includes(obj.name)) {
      assert.equal(updated.find(row => row.name === obj.name).sql, obj.sql);
    }
    assert.deepEqual(await query("PRAGMA foreign_key_check"), []);
    console.log("0005 → 0006 · rollback, referencias, históricos y controles conservados");
    const lifecycle = migration("0007_media_lifecycle.sql");
    await assert.rejects(db.batch([...lifecycle, db.prepare("INSERT INTO editorial_guard VALUES ('conflict')")]), /conflict/);
    assert.deepEqual(await snapshot(), data);
    await db.batch(lifecycle);
    assert.deepEqual(await query("SELECT id FROM project_revisions WHERE state='historical'"), []);
    assert.deepEqual(await query("PRAGMA foreign_key_check"), []);
    const edit = input => editProject(db, actor, { projectId, ...input });
    const [project] = await query("SELECT lock_version FROM projects");
    const draft = await edit({ action: "unarchive", lockVersion: project.lock_version });
    const save = { action: "save", name: "Texto", description: "Cambio de texto", media };
    const saved = await edit({ ...draft, ...save });
    const reduced = await edit({ ...saved, ...save, media: media.slice(1) });
    await assert.rejects(edit({ ...saved, ...save }), e => e.code === "conflict");
    const restored = await edit({ ...reduced, ...save });
    const live = await edit({ ...restored, action: "publish" });
    const next = await edit({ action: "write", base: { lockVersion: live.lockVersion, draft: null },
      name: "Texto nuevo", richText: JSON.parse(rich), bloom: "off", coverId: media[0].assetId, media });
    await edit({ ...next, ...save, media: media.slice(0, 20) });
    console.log("OK · 30 fotos heredadas, publicación, texto y reducción a 20");
  });
} finally {
  rmSync(root, { recursive: true, force: true });
}
