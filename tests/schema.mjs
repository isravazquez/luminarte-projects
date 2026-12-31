import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/d1";
import { getPlatformProxy } from "wrangler";
import { user } from "../src/lib/db/schema/auth.ts";
import { projects, revisions } from "../src/lib/db/schema/projects.ts";
import { assets, revisionAssets } from "../src/lib/db/schema/assets.ts";
import { editorialTests } from "./editorial.mjs";
import { storageTests } from "./storage.mjs";

// Cada reconstrucción empieza sin datos. Nunca usar la persistencia de desarrollo.
async function rebuild(verify) {
  const path = mkdtempSync(resolve(".wrangler/schema-"));
  try {
    const migrate = () => execFileSync(resolve("node_modules/.bin/wrangler"),
      ["d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.jsonc", "--persist-to", path],
      { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, stdio: "pipe" });
    migrate();
    migrate(); // No debe volver a ejecutar el SQL ya aplicado.
    const proxy = await getPlatformProxy({
      // La CLI añade v3 al directorio de --persist-to; el proxy espera la ruta completa.
      configPath: "./wrangler.jsonc", persist: { path: resolve(path, "v3") }, remoteBindings: false, envFiles: [],
    });
    try {
      const db = proxy.env.DB;
      const rows = async query => (await db.prepare(query).all()).results;
      assert.deepEqual((await rows("SELECT name FROM d1_migrations ORDER BY id")).map(row => row.name),
        ["0000_initial.sql", "0001_editorial_guards.sql", "0002_editorial_guard.sql", "0003_identity.sql",
          "0004_revision_options.sql", "0005_media_uploads.sql", "0006_commercial_limits.sql"]);
      const schema = await rows(`SELECT type, name, sql FROM sqlite_schema
        WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'
        AND name <> 'd1_migrations' ORDER BY type, name`);
      const names = type => schema.filter(row => row.type === type).map(row => row.name);
      assert.deepEqual(names("table"), ["account", "assets", "media_gc", "media_uploads", "project_events", "project_revisions",
        "projects", "rate_limit", "revision_assets", "revision_options", "session", "user", "verification"]);
      for (const name of ["revision_draft", "revision_published", "revision_number", "revision_order",
        "projects_slug_unique", "asset_content", "account_subject", "account_provider"]) {
        assert.ok(names("index").includes(name), name);
      }
      assert.equal(names("trigger").length, 25);
      assert.equal(names("index").length, 30);
      assert.ok(names("view").includes("active_google"));
      assert.ok(names("view").includes("editorial_guard"));
      if (verify) await verify(db);
      assert.deepEqual(await rows("PRAGMA foreign_key_check"), []);
      assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
      console.log(`D1 local: 13 tablas, ${names("index").length} índices explícitos, 25 triggers, integridad OK`);
      return schema;
    } finally {
      await proxy.dispose();
    }
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
}

async function constraints(binding) {
  const db = drizzle(binding);
  const run = (sql, ...args) => binding.prepare(sql).bind(...args).run();
  const author = crypto.randomUUID();
  const editor = crypto.randomUUID();
  await db.insert(user).values([author, editor].map((id, i) => ({
    id, name: "Test", email: `${id}@example.invalid`, role: i ? "employee" : "admin", status: "active",
  })));
  await assert.rejects(run("UPDATE user SET role = 'other' WHERE id = ?", editor), /access_role/);
  const project = crypto.randomUUID();
  const other = crypto.randomUUID();
  await db.insert(projects).values([project, other].map(id => ({
    id, slug: id, createdBy: author, updatedBy: author,
  })));
  await assert.rejects(run("UPDATE projects SET slug = ? WHERE id = ?", project, other), /UNIQUE/);
  await assert.rejects(run("UPDATE projects SET slug = 'Mal slug' WHERE id = ?", project), /slug_format/);
  const revision = crypto.randomUUID();
  await db.insert(revisions).values({
    id: revision, projectId: project, name: "Test", revisionNumber: 1, createdBy: editor, updatedBy: editor,
  });
  const draft = `INSERT INTO project_revisions (id,project_id,name,revision_number,created_by,updated_by)
    VALUES (?,?, 'Test',2,?,?)`;
  const next = crypto.randomUUID();
  await assert.rejects(run(draft, next, project, editor, editor), /UNIQUE/);
  const file = crypto.randomUUID();
  await db.insert(assets).values({
    id: file, projectId: project, kind: "model", storageKey: file, originalName: "test.glb",
    mimeType: "model/gltf-binary", sizeBytes: 100, uploadedBy: editor,
  });
  const attach = `INSERT INTO revision_assets (revision_id,project_id,asset_id,kind,position) VALUES (?,?,?,?,?)`;
  await assert.rejects(run(attach, revision, project, file, "model", 0), /ready asset/);
  await assert.rejects(run("UPDATE assets SET status='ready' WHERE id=?", file), /asset_status/);
  await run("UPDATE assets SET status='ready',sha256=? WHERE id=?", "a".repeat(64), file);
  await assert.rejects(run(attach, revision, other, file, "model", 0), /FOREIGN KEY/);
  await assert.rejects(run(attach, revision, project, file, "image", 0), /FOREIGN KEY/);
  await assert.rejects(run(attach, revision, project, file, "model", 1), /media_position/);
  await db.insert(revisionAssets).values({
    revisionId: revision, projectId: project, assetId: file, kind: "model", position: 0,
  });
  const options = "INSERT INTO revision_options(revision_id,rich_text,cover_id,bloom) VALUES (?,?,?,?)";
  const document = JSON.stringify({ version: 1, lines: [] });
  await assert.rejects(run(options, revision, document, file, "on"), /invalid revision options/);
  await assert.rejects(run(options, revision, "{}", null, "auto"), /revision_format/);
  await assert.rejects(run(options, revision, document, null, "invalid"), /revision_bloom/);
  await run(options, revision, document, null, "off");
  const publish = `UPDATE project_revisions SET state='published',published_by=?,published_at=unixepoch() WHERE id=?`;
  await assert.rejects(run(publish, editor, revision), /missing public key/);
  await run("UPDATE assets SET public_key=? WHERE id=?", `examples/${file}.glb`, file);
  await run(publish, editor, revision);
  await assert.rejects(run("UPDATE revision_options SET bloom='on' WHERE revision_id=?", revision), /replace revision options/);
  await assert.rejects(run("DELETE FROM revision_options WHERE revision_id=?", revision), /protected revision options/);
  await assert.rejects(run("UPDATE assets SET public_key=NULL WHERE id=?", file), /published asset/);
  await assert.rejects(run("UPDATE assets SET size_bytes=1 WHERE id=?", file), /immutable asset/);
  await assert.rejects(run("DELETE FROM revision_assets WHERE revision_id=?", revision), /protected media/);
  await assert.rejects(run("UPDATE project_revisions SET name='x' WHERE id=?", revision), /invalid revision/);
  await run(draft, next, project, editor, editor);
  await assert.rejects(run(publish, editor, next), /UNIQUE/);
  await run("UPDATE projects SET archived_at=unixepoch() WHERE id=?", project);
  await assert.rejects(run(options, next, document, null, "auto"), /invalid revision options/);
  assert.equal(await binding.prepare("SELECT state FROM project_revisions WHERE id=?").bind(revision).first("state"),
    "published");
  await assert.rejects(run("UPDATE project_revisions SET name='x' WHERE id=?", next), /invalid revision/);
  await run("UPDATE project_revisions SET state='historical' WHERE id=?", revision);
  await assert.rejects(run("DELETE FROM revision_options WHERE revision_id=?", revision), /protected revision options/);
  await assert.rejects(run("DELETE FROM project_revisions WHERE id=?", revision), /protected revision/);
  await assert.rejects(run("UPDATE projects SET slug='new-slug' WHERE id=?", project), /permanent slug/);
  await assert.rejects(run("DELETE FROM user WHERE id=?", editor), /FOREIGN KEY/);
}

mkdirSync(".wrangler", { recursive: true });
mkdirSync("dist/client", { recursive: true });
assert.deepEqual(await rebuild(constraints), await rebuild(async db => {
  await editorialTests(db);
  await storageTests(db);
}));
console.log("OK · dos reconstrucciones idénticas y restricciones editoriales");
