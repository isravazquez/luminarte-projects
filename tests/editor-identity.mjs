import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function editorTests({ db, check, send, edit, admin, employee, adminId, employeeId }) {
  const id = randomUUID();
  const url = `/admin/projects/${id}`;
  const run = sql => db.prepare(sql).run();
  const read = sql => db.prepare(sql).bind(id).first();
  const post = (status, command, who = admin) => edit(status, who, command,
    { "x-editor-user": who === admin ? adminId : employeeId });
  const version = ({ lockVersion, revisionId, editVersion }) => ({ lockVersion, draft: { revisionId, editVersion } });
  const richText = { version: 1, lines: [{ bullet: true,
    runs: [{ text: 'Texto <img src=x onerror="alert(1)"> *literal*', bold: true, italic: true }] }] };
  const create = { action: "write", projectId: id, base: null, name: "Rótulo Ámbar", richText,
    coverId: null, bloom: "auto", media: [] };
  const before = await db.prepare("SELECT count(*) n FROM projects").first("n");
  await check(303, "/admin/projects/new");
  await check(303, "/admin/preview");
  await check(200, "/admin/projects/new", employee);
  await check(200, "/admin/preview", admin);
  assert.equal(await db.prepare("SELECT count(*) n FROM projects").first("n"), before);
  await edit(401, "", create);
  await edit(403, admin, create, { "x-editor-user": employeeId });
  await post(400, { ...create, name: "   " });
  await post(400, { ...create, richText: { ...richText, version: 2 } });
  await post(400, { ...create, richText: { ...richText, html: "<script>" } });
  await run("CREATE TRIGGER fail_options BEFORE INSERT ON revision_options BEGIN SELECT RAISE(ABORT,'failed'); END");
  await post(503, create);
  await run("DROP TRIGGER fail_options");
  for (const table of ["projects", "project_revisions", "project_events"]) {
    assert.equal(await read(`SELECT 1 FROM ${table} WHERE ${table === "projects" ? "id" : "project_id"}=?`), null);
  }
  const first = await (await post(200, create, employee)).json();
  await post(409, create);
  const html = await (await check(200, url, admin)).text();
  assert.ok(html.includes("Rótulo Ámbar") && !html.includes("<img src=x") && !html.includes("storage_key"));
  const initial = await read(`SELECT r.description,o.rich_text FROM project_revisions r JOIN revision_options o
    ON r.id=o.revision_id WHERE r.project_id=?`);
  assert.deepEqual(JSON.parse(initial.rich_text), richText);
  assert.equal(initial.description, richText.lines[0].runs[0].text);
  const body = { ...create, base: version(first) };
  const requests = [[admin, adminId, "Uno"], [employee, employeeId, "Dos"]].map(([cookie, user, name]) =>
    send("/api/editorial", cookie, JSON.stringify({ ...body, name }), {
      "content-type": "application/json", "x-editor-user": user,
    }));
  const results = await Promise.all(requests);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  const winner = await results.find(r => r.status === 200).json();
  const { slug } = await read("SELECT slug FROM projects WHERE id=?");
  assert.equal(slug, `${results[0].status === 200 ? "uno" : "dos"}-${id.slice(0, 8)}`);
  const publish = { ...winner, projectId: id, action: "publish" };
  const share = `/admin/share/${slug}`;
  await check(303, share);
  await check(404, share, admin);
  await edit(403, employee, publish, { "x-editor-user": adminId });
  await post(409, { ...publish, editVersion: first.editVersion });
  const live = await (await post(200, publish, employee)).json();
  await post(409, publish);
  const publicName = results[0].status === 200 ? "Uno" : "Dos";
  assert.deepEqual(await (await check(200, share, employee)).json(), { name: publicName });
  const published = () => send(`/preview/${slug}`).then(r => r.text());
  const original = await published();
  const bodyHTML = original.slice(original.indexOf("<body"));
  assert.ok(bodyHTML.includes("*literal*") && bodyHTML.includes("&lt;img src=x") && !bodyHTML.includes("<img src=x"));
  assert.match(bodyHTML, /<li[^>]*><strong><em>Texto &lt;img/);
  await assert.rejects(db.prepare("DELETE FROM revision_options WHERE revision_id=?").bind(first.revisionId).run());
  const next = { ...body, base: { lockVersion: live.lockVersion, draft: null }, name: "Solo privado" };
  const saved = await (await post(200, next)).json();
  await post(409, next, employee);
  assert.equal((await read("SELECT slug FROM projects WHERE id=?")).slug, slug);
  assert.equal(await published(), original);
  assert.deepEqual(await (await check(200, share, admin)).json(), { name: publicName });
  await post(409, { ...next, base: version(saved), name: "No guardar", coverId: randomUUID() });
  assert.equal((await read("SELECT name FROM project_revisions WHERE project_id=? AND state='draft'")).name, next.name);
  await post(200, { ...create, projectId: randomUUID(), copyFrom: id }, employee);
  await edit(200, admin, { ...saved, action: "discard", projectId: id });
  const draft = await (await edit(200, employee, { action: "draft", projectId: id, lockVersion: saved.lockVersion + 1 })).json();
  assert.equal(await db.prepare("SELECT rich_text FROM revision_options WHERE revision_id=?").bind(draft.revisionId).first("rich_text"),
    initial.rich_text);
  const replacement = await (await post(200, { ...next, base: version(draft), name: "Segunda edición",
    richText: { version: 1, lines: [] } })).json();
  const update = { ...replacement, projectId: id, action: "publish" };
  await run("CREATE TRIGGER skip_live BEFORE UPDATE OF state ON project_revisions WHEN NEW.state='published' BEGIN SELECT RAISE(IGNORE); END");
  await post(409, update);
  await run("DROP TRIGGER skip_live");
  assert.equal(await published(), original);
  const updated = await (await post(200, update)).json();
  await post(409, update, employee);
  assert.deepEqual(await (await check(200, share, employee)).json(), { name: "Segunda edición" });
  const html2 = await (await send(`/preview/${slug}?revision=${first.revisionId}`)).text();
  assert.ok(html2.includes("Segunda edición") && !html2.includes("*literal*"));
  await edit(200, admin, { action: "archive", projectId: id, lockVersion: updated.lockVersion });
  await check(404, share, employee);
  await check(200, share, admin);
  await post(409, update, employee);
  await check(404, url, employee);
  await post(409, { ...body, base: version(draft) });
  console.log("OK · editor: atomicidad, texto seguro, dos usuarios, versiones, copia y publicación intacta");
}
