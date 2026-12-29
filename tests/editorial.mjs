import assert from "node:assert/strict";
import { editProject, EditorialError } from "../src/lib/db/editorial.ts";
import { syntheticActor } from "./actors.mjs";
import { readPublishedProposal } from "../src/lib/content/d1.ts";

export async function editorialTests(db) {
  const uuid = () => crypto.randomUUID();
  const [admin, ana, leo, projectId] = [uuid(), uuid(), uuid(), uuid()];
  const stmt = (sql, ...args) => db.prepare(sql).bind(...args);
  const run = (sql, ...args) => stmt(sql, ...args).run();
  const rows = async (sql, ...args) => (await stmt(sql, ...args).all()).results;
  const actors = new Map();
  const submit = (actor, command) => editProject(db, actors.get(actor), { projectId, ...command });
  const snapshot = async () => Promise.all(["projects", "project_revisions", "assets", "revision_assets", "revision_options", "project_events"]
    .map(name => rows(`SELECT * FROM ${name} ORDER BY rowid`)));
  const content = id => rows(`SELECT r.name,r.description,a.asset_id,a.kind,a.position,a.alt_text
    FROM project_revisions r LEFT JOIN revision_assets a ON a.revision_id=r.id
    WHERE r.id=? ORDER BY a.kind,a.position`, id);
  const published = () => rows("SELECT id,published_by FROM project_revisions WHERE state='published'");
  async function rejected(actor, command, code) {
    const before = await snapshot();
    await assert.rejects(submit(actor, command), error => {
      assert.ok(error instanceof EditorialError, String(error));
      assert.equal(error.code, code, String(error.cause));
      return true;
    });
    assert.deepEqual(await snapshot(), before);
  }
  async function race(first, second) {
    const results = await Promise.allSettled([first, second]);
    const winner = results.findIndex(r => r.status === "fulfilled");
    assert.ok(winner >= 0, String(results[0].reason?.cause));
    const loser = results[1 - winner];
    assert.equal(loser.status, "rejected");
    assert.ok(["conflict", "archived"].includes(loser.reason.code), String(loser.reason.cause));
    return { winner, version: results[winner].value };
  }
  for (const id of [admin, ana, leo]) {
    await run(`INSERT INTO user(id,name,email,role,status) VALUES (?,'Test',?,?,'active')`,
      id, `${id}@example.invalid`, id === admin ? "admin" : "employee");
    actors.set(id, await syntheticActor(db, id));
  }
  const create = { action: "create", slug: "prueba-3c" };
  const start = await submit(ana, create);
  await rejected(ana, create, "conflict");
  await rejected(leo, { ...create, projectId: uuid() }, "slug");
  const files = [];
  for (const [kind, mime] of [["model", "model/gltf-binary"], ["image", "image/jpeg"],
    ["image", "image/webp"], ["video", "video/mp4"], ["image", "image/png"], ["video", "video/mp4"]]) {
    const id = uuid();
    await run(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,mime_type,
      size_bytes,sha256,status,uploaded_by) VALUES (?,?,?,?,?,'test',?,100,?,'ready',?)`,
      id, projectId, kind, id, files.length === 4 ? null : `public/${id}`, mime, String(files.length).repeat(64), ana);
    files.push({ assetId: id, kind, position: [2, 3].includes(files.length) ? 1 : 0, altText: `Texto ${files.length}` });
  }
  const media = [...files.slice(0, 4), files[5]];
  const reverse = media.map(f => f.kind === "image" ? { ...f, position: 1 - f.position } : f);
  const save = (v, name, media) => ({ ...v, action: "save", name, description: `Descripción ${name}`, media });
  const forms = [save(start, "Ana", media), save(start, "Leo", reverse)];
  const original = structuredClone(forms);
  const saved = await race(submit(ana, forms[0]), submit(leo, forms[1]));
  const v = saved.version;
  assert.deepEqual(forms, original);
  assert.deepEqual(v, { ...start, lockVersion: 1, editVersion: 1 });
  const first = await content(v.revisionId);
  const form = forms[saved.winner];
  assert.deepEqual(first, form.media.map(f => ({
    name: form.name, description: form.description, asset_id: f.assetId, kind: f.kind,
    position: f.position, alt_text: f.altText,
  })).sort((a, b) => a.kind.localeCompare(b.kind) || a.position - b.position));
  await rejected(ana, { ...forms[0], lockVersion: v.lockVersion }, "conflict");
  await rejected(leo, forms[1], "conflict");
  await rejected(admin, { ...start, action: "archive" }, "conflict");
  await rejected(ana, { ...v, action: "publish", revisionId: uuid() }, "conflict");
  await rejected(ana, { ...v, action: "publish", editVersion: 0 }, "conflict");
  await rejected(leo, { ...v, action: "discard", editVersion: 0 }, "conflict");
  await rejected(ana, save(v, "Incompleto", {}), "media");
  await rejected(ana, save(v, "No guardar", [...media, media[0]]), "media");
  console.log("OK edición simultánea, orden, versión obsoleta y reversión de guardado parcial");

  const publish = { ...v, action: "publish" };
  const live = await race(submit(ana, publish), submit(leo, publish));
  const origin = "https://media.example.invalid";
  const read = async () => {
    let queries = 0;
    const proposal = await readPublishedProposal({
      prepare(sql) {
        queries++;
        return db.prepare(sql);
      },
    }, create.slug, origin);
    assert.equal(queries, 1);
    return proposal;
  };
  const url = file => {
    const ext = ["glb", "jpg", "webp", "mp4", "png", "mp4"][files.findIndex(f => f.assetId === file.assetId)];
    return `${origin}/media/live/${create.slug}/${file.assetId}.${ext}`;
  };
  const initial = {
    slug: create.slug, name: form.name, description: form.description, model: url(files[0]),
    images: form.media.filter(f => f.kind === "image").sort((a, b) => a.position - b.position).map(url),
    videos: [url(files[5]), url(files[3])],
  };
  assert.deepEqual(await read(), initial);
  assert.deepEqual(await published(), [{ id: v.revisionId, published_by: [ana, leo][live.winner] }]);
  assert.deepEqual(await content(v.revisionId), first);
  await rejected(ana, publish, "conflict");
  const next = await submit(leo, { ...live.version, action: "draft" });
  assert.deepEqual(await content(next.revisionId), first);
  await rejected(ana, { ...next, action: "archive" }, "access");
  await run("UPDATE user SET status='disabled' WHERE id=?", ana);
  await rejected(ana, save(next, "Sin permiso", []), "access");
  await run("UPDATE user SET status='active' WHERE id=?", ana);
  await rejected(ana, save(next, "Sesión revocada", []), "access");
  actors.set(ana, await syntheticActor(db, ana));
  await rejected(ana, { ...save(next, "Otro", media), slug: "otro-enlace" }, "permanent");
  await rejected(admin, { ...next, action: "restore", revisionId: v.revisionId }, "draft");
  const pending = await submit(leo, save(next, "Segunda", [files[4]]));
  const republish = { ...pending, action: "publish" };
  await rejected(leo, republish, "media");
  await run("UPDATE assets SET public_key=? WHERE id=?", `public/${files[4].assetId}`, files[4].assetId);
  // Falla tras retirar la anterior y promover el borrador, justo al registrar el evento.
  await run(`CREATE TRIGGER test_failure BEFORE INSERT ON project_events WHEN NEW.action='published'
    BEGIN SELECT RAISE(ABORT,'test late failure'); END`);
  try {
    await rejected(leo, republish, "unknown");
  } finally {
    await run("DROP TRIGGER test_failure");
  }
  const second = await submit(leo, republish);
  const replacement = { slug: create.slug, name: "Segunda", description: "Descripción Segunda",
    images: [url(files[4])], model: null, videos: [] };
  assert.deepEqual(await read(), replacement);
  await rejected(leo, republish, "conflict");
  assert.deepEqual(await published(), [{ id: pending.revisionId, published_by: leo }]);
  assert.deepEqual(await content(pending.revisionId), [{
    name: "Segunda", description: "Descripción Segunda", asset_id: files[4].assetId,
    kind: "image", position: 0, alt_text: files[4].altText,
  }]);
  assert.equal((await rows("SELECT id FROM project_events WHERE action='published'")).length, 2);
  assert.deepEqual(await content(v.revisionId), first);
  console.log("OK publicación simultánea, reintento, recurso sin clave y fallo tardío con rollback");

  const restore = { ...second, action: "restore", revisionId: v.revisionId };
  await rejected(ana, restore, "access");
  const recovered = await submit(admin, restore);
  assert.deepEqual(await read(), replacement);
  assert.notEqual(recovered.revisionId, v.revisionId);
  assert.deepEqual(await content(recovered.revisionId), first);
  await rejected(admin, { ...restore, lockVersion: recovered.lockVersion }, "draft");
  await rejected(admin, restore, "conflict");
  const archive = { ...recovered, action: "archive" };
  const edit = save(recovered, "Edición", reverse);
  const simultaneous = await race(submit(admin, archive), submit(ana, edit));
  const archived = simultaneous.winner === 0 ? simultaneous.version :
    await submit(admin, { ...simultaneous.version, action: "archive" });
  await rejected(leo, edit, "archived");
  assert.deepEqual(await published(), [{ id: pending.revisionId, published_by: leo }]);
  const active = await submit(admin, { ...archived, action: "unarchive" });
  await rejected(ana, edit, "conflict");
  assert.equal((await content(active.revisionId))[0].name, simultaneous.winner === 0 ? form.name : edit.name);
  const discarded = await submit(leo, { ...active, action: "discard" });
  assert.equal(discarded.revisionId, null);
  assert.deepEqual(await rows("SELECT revision_id FROM project_events WHERE action='revision_restored'"),
    [{ revision_id: null }]);
  assert.deepEqual(await content(v.revisionId), first);
  const off = await submit(admin, { ...discarded, action: "unpublish", revisionId: pending.revisionId });
  assert.equal(await read(), null);
  assert.deepEqual(await published(), []);
  assert.deepEqual(await content(off.revisionId), await content(pending.revisionId));
  const cleared = await submit(ana, { ...off, action: "discard" });
  const copy = await submit(admin, { ...restore, lockVersion: cleared.lockVersion });
  assert.equal(await read(), null);
  await rejected(ana, { ...save(copy, "Otro", media), slug: "otro-enlace" }, "permanent");
  const final = await race(submit(leo, save(copy, "Nueva", reverse)), submit(ana, { ...copy, action: "publish" }));
  if (final.winner === 0) {
    assert.deepEqual(await published(), []);
    assert.equal((await content(copy.revisionId))[0].name, "Nueva");
    await submit(leo, { ...final.version, action: "publish" });
  } else {
    assert.deepEqual(await content(copy.revisionId), first);
  }
  assert.equal((await published())[0].id, copy.revisionId);
  assert.deepEqual(await rows("SELECT slug FROM projects"), [{ slug: create.slug }]);
  console.log("OK recuperación, archivo concurrente, descarte, despublicación, enlace y edición frente a publicación");

  const version = await stmt("SELECT lock_version AS lockVersion FROM projects WHERE id=?", projectId).first();
  const base = await submit(ana, { ...version, action: "draft" });
  const richText = { version: 1, lines: [{ bullet: true, runs: [{ text: "Luz", bold: true, italic: true }] }] };
  const formatted = await submit(ana, { action: "write", name: "Luz", richText, media: reverse,
    coverId: files[1].assetId, bloom: "off", base: { lockVersion: base.lockVersion,
      draft: { revisionId: base.revisionId, editVersion: base.editVersion } } });
  const details = async id => [await content(id), await rows(
    "SELECT rich_text,cover_id,bloom FROM revision_options WHERE revision_id=?", id)];
  const expected = await details(formatted.revisionId);
  const release = await submit(ana, { ...formatted, action: "publish" });
  const visible = await read();
  assert.equal(visible.cover, url(files[1]));
  assert.equal(visible.bloom, "off");
  assert.deepEqual(visible.lines, richText.lines);
  const withdraw = { ...release, action: "unpublish", revisionId: formatted.revisionId };
  await run("CREATE TRIGGER skip_options BEFORE INSERT ON revision_options BEGIN SELECT RAISE(IGNORE); END");
  await rejected(admin, withdraw, "conflict");
  assert.deepEqual(await read(), visible);
  await run("DROP TRIGGER skip_options");
  const kept = await submit(admin, withdraw);
  assert.deepEqual(await details(kept.revisionId), expected);
  assert.equal(await read(), null);
  const again = await submit(leo, { ...kept, action: "publish" });
  assert.deepEqual(await read(), visible);
  const archivedLive = await submit(admin, { ...again, action: "archive" });
  assert.deepEqual(await read(), visible);
  const removed = await submit(admin, { ...archivedLive, action: "unpublish", revisionId: kept.revisionId });
  assert.equal(removed.revisionId, null);
  assert.equal(await read(), null);
  const restored = await submit(admin, { ...removed, action: "unarchive" });
  assert.deepEqual(await details(restored.revisionId), expected);
  assert.equal(await read(), null);
  const last = await submit(ana, { ...restored, action: "publish" });
  const privateDraft = await submit(leo, { ...last, action: "draft" });
  const own = await submit(leo, save(privateDraft, "Prioridad", media));
  const prior = await details(own.revisionId);
  const hidden = await submit(admin, { ...own, action: "archive" });
  const withdrawn = await submit(admin, { ...hidden, action: "unpublish", revisionId: restored.revisionId });
  const back = await submit(admin, { ...withdrawn, action: "unarchive" });
  assert.equal(back.revisionId, own.revisionId);
  assert.deepEqual(await details(back.revisionId), prior);
  console.log("OK despublicación activa y archivada, formato, portada, Bloom, multimedia, rollback y prioridad del borrador");
}
