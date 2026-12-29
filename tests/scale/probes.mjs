import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { editProject } from "../../src/lib/db/editorial.ts";
import { slug, usdz } from "./seed.mjs";
import { fixtures } from "./proposals.mjs";
import { publishedQuery, readPublishedProposal } from "../../src/lib/content/d1.ts";
import { operators } from "./operators.mjs";
import { syntheticActor } from "../actors.mjs";
import { listQuery, parseFilters } from "../../src/lib/admin/projects.ts";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

const samples = 20;
const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(p * values.length) - 1];

export async function probes(db, n, rich = false) {
  const metrics = {}, plans = {};
  function record(label, results, start) {
    const sum = field => results.reduce((total, r) => total + r.meta[field], 0);
    (metrics[label] ??= []).push({
      reads: sum("rows_read"), writes: sum("rows_written"), ms: performance.now() - start,
    });
  }
  async function query(label, expected, sql, ...args) {
    const plan = await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...args).all();
    plans[label] = plan.results.map(r => r.detail);
    let result;
    for (let i = 0; i < samples; i++) {
      const start = performance.now();
      result = await db.prepare(sql).bind(...args).all();
      record(label, [result], start);
      assert.equal(result.results.length, expected, label);
      assert.equal(result.meta.rows_written, 0);
    }
    return result.results;
  }
  const target = slug(n - 1);
  const [project] = await query("exact", 1, "SELECT id FROM projects WHERE slug=?", target);
  await query("prefix", 25, "SELECT slug FROM projects WHERE slug GLOB ? ORDER BY slug LIMIT 25",
    `${target.slice(0, -2)}*`);
  await query("substring", 1, "SELECT slug FROM projects WHERE slug LIKE ? ORDER BY slug LIMIT 25",
    `%${target.slice(-5)}%`);
  const list = `SELECT p.id,p.updated_at,p.slug,r.name FROM projects p
    LEFT JOIN project_revisions r ON r.project_id=p.id AND r.state='published'`;
  const active = `${list} WHERE p.archived_at IS NULL`;
  const order = "ORDER BY p.updated_at DESC,p.id DESC LIMIT 25";
  await query("recent", 25, `${active} ${order}`);
  await query("archived", 25, `${list} WHERE p.archived_at IS NOT NULL ORDER BY p.archived_at DESC,p.id DESC LIMIT 25`);
  await query("name", 1, `${active} AND r.name LIKE ? ${order}`, `%${target}%`);
  const depth = n * 0.8;
  const anchor = await db.prepare(`SELECT updated_at,id FROM projects WHERE archived_at IS NULL
    ORDER BY updated_at DESC,id DESC LIMIT 1 OFFSET ?`).bind(depth - 1).first();
  const deep = await query("offset", 25, `${active} ${order} OFFSET ?`, depth);
  const cursor = await query("cursor", 25, `${active} AND (p.updated_at,p.id)<(?,?) ${order}`, anchor.updated_at, anchor.id);
  assert.deepEqual(cursor, deep);
  await query("history", 4, `SELECT id,name,state,published_at FROM project_revisions
    WHERE project_id=? ORDER BY revision_number DESC`, project.id);
  await query("events", 11, `SELECT action,user_id,created_at FROM project_events
    WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT 25`, project.id);
  async function measurePublic(label, expected, slug) {
    const { sql, params } = publishedQuery(db, slug).toSQL();
    await query(label, expected, sql, ...params);
    assert.ok(plans[label].every(step => !step.startsWith("SCAN ")), plans[label].join("\n"));
    return readPublishedProposal(db, slug, "https://media.example.invalid");
  }
  const live = await measurePublic("public", usdz ? 9 : 8, target);
  assert.equal(Boolean(live.usdz?.endsWith(".usdz")), usdz);
  assert.equal(live.images.length, 6);
  assert.equal(live.videos.length, 1);
  assert.ok(live.model && live.name.endsWith("· 4"));
  if (rich) {
    assert.equal(live.cover, live.images[1]);
    assert.equal(live.bloom, "off");
    assert.equal(live.lines[0].runs.length, 3);
  }
  assert.equal(await measurePublic("missing", 0, "no-existe"), null);
  assert.ok(await measurePublic("archivedPublic", usdz ? 9 : 8, slug(n)));

  const dialect = new SQLiteSyncDialect();
  for (const [label, params, expected] of [
    ["panel", {}, 26],
    ["panelLink", { q: `https://projects.invalid/preview/${target}` }, 1],
    ["panelName", { q: `Letras luminosas · ${target}` }, 1],
    ["panelSlug", { q: target }, 1],
    ["panelAZ", { sort: "name" }, 26],
    ["panelArchived", { view: "archived" }, 26],
    ["panelCreated", { sort: "created" }, 26],
    ["panelNoDraft", { status: "Borrador" }, 0],
  ]) {
    const { sql, params: args } = dialect.sqlToQuery(listQuery(parseFilters(new URLSearchParams(params))));
    const rows = await query(label, expected, sql, ...args);
    if (label === "panelLink") assert.equal(`https://media.example.invalid/media/live/${target}/${rows[0].image.split(":")[0]}.webp`,
      live.cover ?? live.images[0]);
  }

  const users = (await db.prepare("SELECT id FROM user ORDER BY name").all()).results;
  const [admin, employee] = await Promise.all(users.map(row => syntheticActor(db, row.id)));
  // Observar los resultados del batch sin cambiar el SQL ni el servicio de 3C.
  for (let i = 0; i < samples; i++) {
    const actor = i % 2 ? admin : employee;
    const run = async (label, projectId, command, user = actor) => {
      const start = performance.now();
      return editProject({
        prepare: sql => db.prepare(sql),
        async batch(statements) {
          const results = await db.batch(statements);
          record(label, results, start);
          return results;
        },
      }, user, { projectId, ...command });
    };
    const createdId = randomUUID();
    const write = { action: "write", name: "Guardado integrado", media: [], bloom: "auto", coverId: null,
      richText: { version: 1, lines: [{ bullet: true, runs: [{ text: "Prueba", bold: true, italic: true }] }] } };
    await run("editorCreate", randomUUID(), { ...write, base: null });
    const created = await run("create", createdId, { action: "create", slug: `nuevo-${i}` });
    const assetStart = performance.now();
    const assets = await db.batch(Array.from({ length: 10 }, (_, k) => {
      const asset = randomUUID();
      return db.prepare(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,mime_type,
        size_bytes,sha256,status,uploaded_by) VALUES (?,?,'image',?,?,'local.webp','image/webp',550000,?,'ready',?)`)
        .bind(asset, createdId, `projects/${createdId}/images/${asset}.webp`, `media/${asset}.webp`, String(k).repeat(64), actor.userId);
    }));
    record("tenAssets", assets, assetStart);
    const images = (await db.prepare("SELECT id FROM assets WHERE project_id=? ORDER BY id LIMIT 8")
      .bind(createdId).all()).results.map(({ id }, position) => ({ assetId: id, kind: "image", position, altText: null }));
    assert.equal(assets.length, 10);
    const initial = await run("firstSave", createdId, { ...created, action: "save", name: "Nueva", description: "Local", media: images });
    await run("publish", createdId, { ...initial, action: "publish" });
    const { id, lock_version: lockVersion } = await db.prepare("SELECT id,lock_version FROM projects WHERE slug=?")
      .bind(slug(1 + i * 10)).first();
    const draft = await run("draft", id, { action: "draft", lockVersion });
    const media = (await db.prepare(`SELECT asset_id AS assetId,kind,position,alt_text AS altText,model_asset_id AS modelAssetId
      FROM revision_assets WHERE revision_id=?`).bind(draft.revisionId).all()).results;
    assert.equal(media.length, usdz ? 9 : 8);
    const saved = await run("save", id, { ...draft, action: "save", media, name: "Actualizado", description: "Local" });
    const published = await run("republish", id, { ...saved, action: "publish" });
    const source = await db.prepare("SELECT id,name FROM project_revisions WHERE project_id=? AND revision_number=1")
      .bind(id).first();
    const restored = await run("restore", id, { ...published, action: "restore", revisionId: source.id }, admin);
    assert.equal(await db.prepare("SELECT name FROM project_revisions WHERE id=?").bind(restored.revisionId).first("name"), source.name);
    const discarded = await run("discard", id, { ...restored, action: "discard" });
    const archived = await run("archive", id, { ...discarded, action: "archive" }, admin);
    const active = await run("unarchive", id, { ...archived, action: "unarchive" }, admin);
    const kept = await run("unpublish", id, { ...active, action: "unpublish", revisionId: saved.revisionId }, admin);
    const { lockVersion: version, revisionId, editVersion } = kept;
    const edited = await run("editorUpdate", id, { ...write, media, bloom: "off",
      coverId: media.find(file => file.kind === "image").assetId,
      base: { lockVersion: version, draft: { revisionId, editVersion } } });
    const liveVersion = await run("editorPublish", id, { ...edited, action: "publish" });
    await run("editorWithdraw", id, { ...liveVersion, action: "unpublish", revisionId: edited.revisionId }, admin);
  }
  await operators(db, [admin, employee]);
  const equivalence = await fixtures(db, employee);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  assert.equal(await db.prepare("PRAGMA quick_check").first("quick_check"), "ok");
  const summary = {};
  for (const [label, values] of Object.entries(metrics)) {
    assert.equal(values.length, samples);
    const ms = values.map(v => v.ms);
    summary[label] = {
      reads: Math.max(...values.map(v => v.reads)), writes: Math.max(...values.map(v => v.writes)),
      p50: +percentile(ms, 0.5).toFixed(3), p95: +percentile(ms, 0.95).toFixed(3),
    };
  }
  console.table(summary);
  return { samples, summary, equivalence, plans };
}
