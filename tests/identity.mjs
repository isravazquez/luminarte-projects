import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { provider } from "../experiments/cloudflare-poc/validation/auth.mjs";
import { editorTests } from "./editor-identity.mjs";
import { mediaBucket } from "../src/lib/storage/sign.ts";
import { triangle } from "./fixtures/media-7d/samples.mjs";

// Probar el Worker de Astro compilado, sin sockets de salida ni credenciales del entorno.
const origin = "https://projects.invalid";
const account = "a".repeat(32);
const endpoint = `https://${account}.r2.cloudflarestorage.com`;
const interactive = process.argv.includes("--panel");
const transitioning = process.argv.includes("--transition");
assert.ok(!(interactive && transitioning));
const panel = interactive ? await import("./panel/local.mjs") : null;
const google = provider(origin);
const secret = () => randomBytes(32).toString("hex");
const gate = secret();
const server = resolve("dist/server");
const config = JSON.parse(readFileSync(`${server}/wrangler.json`, "utf8"));
assert.equal(config.observability.redact_query_string, true);
mkdirSync(".wrangler", { recursive: true });
const root = interactive ? resolve(".wrangler/panel-6f") : mkdtempSync(resolve(".wrangler/identity-"));
const start = "/api/auth/sign-in/social";
const callback = "/api/auth/callback/google";
const logout = "/api/auth/sign-out";
const session = "/api/auth/session";
const listing = "/admin/projects";
const staff = { email: "synthetic.staff@gmail.com", sub: "20002" };

async function exercise(mf, db) {
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const count = table => db.prepare(`SELECT count(*) AS n FROM ${table}`).first("n");
  let ip = 1;
  const send = (path, cookie = "", body, headers = {}) => mf.dispatchFetch(origin + path, {
    method: body === undefined ? "GET" : "POST", redirect: "manual", body,
    headers: { cookie, "cf-connecting-ip": `192.0.2.${ip}`,
      ...(body === undefined ? { "sec-fetch-site": path.startsWith(callback) ? "cross-site" : "same-origin" } :
        { origin, "content-type": "application/x-www-form-urlencoded" }), ...headers },
  });
  async function check(status, ...args) {
    const response = await send(...args);
    assert.equal(response.status, status, `${args[0].split("?")[0]}: HTTP ${response.status}, esperado ${status}`);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    if (status >= 400) assert.ok(!response.headers.has("set-cookie") && !response.headers.has("location"));
    return response;
  }
  const cookies = response => response.headers.getSetCookie().map(value => {
    assert.ok(/;\s*Secure/i.test(value) && /HttpOnly/i.test(value) && /SameSite=Lax/i.test(value) && !/Domain=/i.test(value));
    return value.split(";")[0];
  }).join("; ");
  await check(401, session);
  for (const path of ["/admin", listing]) {
    assert.equal((await check(303, path)).headers.get("location"), "/login");
  }
  await check(404, start, "", "");
  await check(404, "/login", "", "gate=wrong");
  const ticket = cookies(await check(303, "/login", "", `gate=${gate}`));
  assert.ok((await (await check(200, "/login", ticket)).text()).includes("Continuar con Google"));
  // Astro rechaza el formulario antes de entrar al handler y aplicar sus cabeceras.
  const crossSite = await send(start, ticket, "", { "sec-fetch-site": "cross-site" });
  assert.equal(crossSite.status, 403);
  assert.ok(!crossSite.headers.has("set-cookie") && !crossSite.headers.has("location"));
  await check(400, start, ticket, "requestSignUp=true");
  await check(400, start, ticket, "provider=github");
  for (const action of ["sign-up/email", "sign-in/email", "link-social", "reset-password", "update-user"]) {
    await check(404, `/api/auth/${action}`, ticket, "");
  }
  await check(400, `${callback}?state=x&state=y&code=z`, ticket);
  await check(400, `${callback}?state=x&code=z&iss=wrong`, ticket);
  async function begin(claims = {}, invalid = false) {
    ip++;
    const response = await check(303, start, ticket, "");
    const url = new URL(response.headers.get("location"));
    assert.ok(url.origin === "https://accounts.google.com");
    const q = url.searchParams;
    assert.ok(q.get("redirect_uri") === origin + callback && q.get("state") && q.get("code_challenge"));
    assert.equal(q.get("code_challenge_method"), "S256");
    assert.deepEqual(q.get("scope").split(" ").sort(), ["email", "openid", "profile"]);
    return [`${callback}?code=${google.issue(q, claims, invalid)}&state=${q.get("state")}`, `${ticket}; ${cookies(response)}`];
  }
  const signed = response => {
    assert.ok(response.headers.get("location") === origin + listing);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const token = response.headers.getSetCookie().find(value => value.startsWith("__Secure-better-auth.session_token="));
    assert.ok(token && /Max-Age=43200\b/i.test(token));
    cookies(response);
    return token.split(";")[0];
  };
  const login = async claims => signed(await check(303, ...await begin(claims)));
  const command = (path, status, cookie, body, headers = {}) =>
    check(status, path, cookie, JSON.stringify(body), { "content-type": "application/json", ...headers });
  const users = (...args) => command("/api/users", ...args);
  const edit = (...args) => command("/api/editorial", ...args);

  const id = randomUUID();
  if (transitioning) {
    const { transition } = await import("./transition.mjs");
    await transition(db, id, send);
    const admin = await login({});
    assert.equal((await (await check(200, session, admin)).json()).id, id);
    await check(303, logout, admin, "");
    await check(401, session, admin);
    await check(403, ...await begin({ sub: "99999" }));
    const second = await login({});
    assert.equal((await (await check(200, session, second)).json()).id, id);
    assert.equal(await count("user"), 1);
    assert.equal(await count("account"), 1);
    assert.ok(await db.prepare(`SELECT 1 FROM active_google g JOIN account a ON a.user_id=g.id
      WHERE g.id=? AND g.role='admin' AND a.provider_id='google' AND a.password IS NULL
      AND a.access_token IS NULL AND a.refresh_token IS NULL AND a.id_token IS NULL`).bind(id).first());
    await assert.rejects(run("UPDATE user SET role='employee'"), /last_admin/);
    const editor = await check(200, `${listing}/new`, second);
    assert.ok(editor.headers.get("content-security-policy").includes("connect-src 'self';"));
    await command("/api/media/uploads", 404, second, {}, { "x-editor-user": id });
    assert.equal(await count("media_uploads"), 0);
    console.log("OK · D1 actualizada, rollback, vínculo Google conservado y segundo acceso");
    return;
  }
  await check(403, ...await begin());
  assert.equal(await count("user"), 0);
  await run(`INSERT INTO user(id,name,email,role,status) VALUES (?,'Test','synthetic.admin@gmail.com','admin','pending')`, id);
  const [path, state] = await begin();
  await check(403, path.replace("state=", "state=x"), state);
  await check(403, path, ticket);
  for (const claims of [{ email_verified: false }, { iss: "wrong" }, { exp: 1 }, { aud: "wrong" },
    { azp: "other" }, { sub: "" }, { email: "another@gmail.com" }]) await check(403, ...await begin(claims));
  await check(403, ...await begin({}, true));
  await run("CREATE TRIGGER fail_activation BEFORE UPDATE ON user BEGIN SELECT RAISE(IGNORE); END");
  const failure = await send(...await begin());
  assert.ok(failure.status >= 400 && !failure.headers.has("set-cookie"));
  await run("DROP TRIGGER fail_activation");
  assert.equal(await count("account"), 0);
  assert.equal(await count("session"), 0);
  const args = await begin();
  const admin = signed(await check(303, ...args));
  const csp = (await check(200, `${listing}/new`, admin)).headers.get("content-security-policy");
  assert.ok(csp.includes(`connect-src 'self' ${endpoint};`));
  assert.ok(!(await check(200, listing, admin)).headers.get("content-security-policy").includes(endpoint));
  await check(403, ...args);
  const { expiresAt, ...sessionIdentity } = await (await check(200, session, admin)).json();
  assert.deepEqual(sessionIdentity, { id, role: "admin" });
  assert.ok(Math.abs(expiresAt - Date.now() - 43200000) < 60000);
  await check(403, ...await begin({ sub: "99999" }));
  console.log("OK · OAuth offline: registro cerrado, origen, PKCE, estado, firma, audiencia y primer vínculo");

  const upload = (status, body, headers = {}, who = admin) =>
    command("/api/media/uploads", status, who, body, { "x-editor-user": id, ...headers });
  const operation = randomUUID();
  const manifest = { action: "reserve", operation, input: {
    action: "write", projectId: randomUUID(), base: null, name: "Sintético", coverSlot: null,
    richText: { version: 1, lines: [] }, bloom: "auto", files: [{
      kind: "video", mimeType: "video/mp4", originalName: "test.mp4", sizeBytes: 33554432, sha256: "a".repeat(64),
    }],
  } };
  await upload(401, manifest, {}, "");
  await upload(403, manifest, { origin: "https://other.invalid" });
  await upload(403, manifest, { "x-editor-user": randomUUID() });
  await upload(400, { ...manifest, userId: id });
  const [reservation] = await (await upload(200, manifest)).json();
  assert.deepEqual(Object.keys(reservation).sort(), ["assetId", "id", "method", "status"]);
  await upload(409, { ...manifest, action: "commit" });
  const sign = { action: "sign", id: reservation.id, numbers: [1, 2, 3, 4] };
  await upload(400, { ...sign, key: "other" });
  await upload(400, { ...sign, numbers: [5] });
  await upload(409, { ...sign, id: randomUUID() });
  const signedParts = await (await upload(200, sign)).json();
  assert.equal(signedParts.parts.length, 4);
  assert.ok(signedParts.parts.every(part => part.url.startsWith(`${endpoint}/${mediaBucket}/pending/`)));
  await upload(400, { action: "prepared", id: reservation.id });
  await upload(200, { action: "cancel", operation });
  await upload(409, sign);
  const photoBytes = readFileSync("tests/fixtures/media-7d/red.png");
  const file = { kind: "image", originalName: "red.png", mimeType: "image/png", sizeBytes: photoBytes.length,
    sha256: createHash("sha256").update(photoBytes).digest("hex") };
  const photoJob = { ...manifest, operation: randomUUID(), input: { ...manifest.input, files: [file] } };
  const [photo] = await (await upload(200, photoJob)).json();
  const verify = { action: "verify", id: photo.id };
  await upload(409, verify);
  await upload(400, { ...verify, sha256: file.sha256 });
  await upload(200, { action: "sign", id: photo.id, numbers: [1] });
  await (await mf.getR2Bucket("MEDIA_BUCKET")).put(`pending/${photo.id}`, photoBytes,
    { httpMetadata: { contentType: file.mimeType } });
  await upload(200, { action: "receive", id: photo.id, parts: [] });
  await upload(403, verify, { "x-editor-user": randomUUID() });
  assert.deepEqual(await (await upload(200, verify)).json(), { prepared: true });
  await upload(200, verify);
  for (const code of ["transfer", "format", "security", "unsupported"]) {
    const model = code === "security" || code === "unsupported";
    const bytes = model ? triangle(m => {
      if (code === "security") m.buffers[0].uri = "https://example.invalid/mesh";
      else m.extensionsRequired = ["UNKNOWN"];
    }) : Buffer.alloc(photoBytes.length);
    const spec = model ? { kind: "model", originalName: "test.glb", mimeType: "model/gltf-binary",
      sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } : file;
    const [sample] = await (await upload(200, { ...photoJob, operation: randomUUID(),
      input: { ...photoJob.input, files: [spec], projectId: randomUUID() } })).json();
    await upload(200, { action: "sign", id: sample.id, numbers: [1] });
    await (await mf.getR2Bucket("MEDIA_BUCKET")).put(`pending/${sample.id}`, bytes,
      { httpMetadata: { contentType: code === "transfer" ? "image/jpeg" : spec.mimeType } });
    const result = await upload(code === "transfer" ? 422 : 200, { action: "receive", id: sample.id, parts: [] });
    const rejection = code === "transfer" ? result : await upload(422, { action: "verify", id: sample.id });
    assert.deepEqual(await rejection.json(), { code });
  }
  console.log("OK · autorización, origen, usuario, lote firmado y cancelación multimedia");

  const invite = { action: "invite", name: "Staff", email: staff.email.toUpperCase() };
  const maintenance = (status, who, body, user = id) =>
    command("/api/media/maintenance", status, who, body, { "x-editor-user": user });
  await maintenance(401, "", { action: "simulate" });
  await maintenance(403, admin, { action: "apply-batch" }, randomUUID());
  await maintenance(400, admin, { action: "simulate", apply: true });
  assert.equal((await (await maintenance(200, admin, { action: "simulate" })).json()).mode, "dry-run");
  assert.equal(await (await mf.getR2Bucket("MEDIA_BUCKET")).head("maintenance/7g.json"), null);
  assert.equal((await (await maintenance(200, admin, { action: "apply-batch" })).json()).mode, "apply");
  await users(401, "", invite);
  await users(403, admin, invite, { origin: "https://other.invalid" });
  await users(400, admin, { ...invite, email: "alias+test@gmail.com" });
  const corporate = { email: "editor@studio.example", sub: "60006" };
  await users(200, admin, { ...invite, email: corporate.email });
  await check(403, ...await begin(corporate));
  await check(403, ...await begin({ ...corporate, hd: "other.example" }));
  await check(303, logout, await login({ ...corporate, hd: "studio.example" }), "");
  await users(400, admin, { ...invite, role: "owner" });
  const employee = await (await users(200, admin, invite)).json();
  assert.equal(employee.status, "pending");
  assert.equal(employee.role, "employee");
  await users(409, admin, invite);
  await users(200, admin, { ...invite, role: "admin", email: "synthetic.pending@gmail.com" });
  const concurrent = { email: "synthetic.concurrent@gmail.com" };
  await users(200, admin, { ...invite, ...concurrent });
  const attempts = [await begin({ ...concurrent, sub: "30003" }), await begin({ ...concurrent, sub: "40004" })];
  const linked = await Promise.all(attempts.map(args => send(...args)));
  assert.deepEqual(linked.map(r => r.status).sort(), [303, 403]);
  await check(303, logout, signed(linked.find(r => r.status === 303)), "");
  const change = (action, userId = employee.id) => ({ action, userId });
  await users(200, admin, change("disable"));
  await check(403, ...await begin(staff));
  assert.equal((await (await users(200, admin, change("activate"))).json()).status, "pending");
  const employeeSession = await login(staff);
  await check(303, "/admin/users");
  await check(403, "/admin/users", employeeSession);
  const directory = await check(200, "/admin/users", admin);
  assert.match(directory.headers.get("cache-control"), /no-store/);
  assert.match(await directory.text(), /synthetic.staff@gmail.com/);
  const identity = () => db.prepare(`SELECT u.id,u.email,u.email_verified,u.role,u.status,a.account_id FROM user u
    JOIN account a ON a.user_id=u.id WHERE u.id=?`).bind(employee.id).first();
  const originalIdentity = await identity();
  const rename = { ...change("rename"), name: "Nombre interno" };
  await users(403, employeeSession, rename);
  await maintenance(403, employeeSession, { action: "apply-batch" }, employee.id);
  await users(400, admin, { ...rename, email: "synthetic.other@gmail.com" });
  await users(400, admin, { ...rename, name: " " });
  await users(409, admin, { ...rename, expected: 1 });
  await users(200, admin, rename);
  assert.deepEqual(await identity(), originalIdentity);
  assert.match(await (await check(200, listing, employeeSession)).text(), /Nombre interno/);
  await assert.rejects(run("UPDATE user SET status='disabled' WHERE id=?", id), /identity:last_admin/);
  const panel = async (cookie, query = "") => {
    const response = await check(200, listing + query, cookie);
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
    const html = await response.text();
    assert.match(html, /src="\/_astro\/Shell\.[^"]+\.js"/);
    assert.match(html, /src="\/_astro\/ProjectList\.[^"]+\.js"/);
    assert.ok(!/Demo|example\.com|synthetic\./i.test(html));
    return html;
  };
  assert.equal((await check(303, "/admin", admin)).headers.get("location"), listing);
  assert.match(await panel(admin), /Sin proyectos/);
  assert.doesNotMatch(await panel(employeeSession), /Archivados|Usuarios/);
  await check(403, listing + "?view=archived", employeeSession);
  await check(400, listing + "?after=invalid", admin);
  await check(400, listing + "?view=archived&view=", employeeSession);
  await check(400, listing + "?role=admin", employeeSession);
  await users(403, employeeSession, { ...change("role"), role: "admin" });
  await users(409, admin, change("disable", id));
  await users(409, admin, { ...change("role", id), role: "employee" });

  const projectId = randomUUID();
  const create = { action: "create", projectId, slug: "identity-test" };
  await edit(401, "", create);
  await edit(400, employeeSession, { ...create, actorId: id });
  const first = await (await edit(200, admin, create)).json();
  const preview = async (name, cookie = "", query = "") => {
    const response = await send(`/preview/identity-test${query}`, cookie);
    assert.equal(response.status, name ? 200 : 404);
    assert.ok(!response.headers.has("set-cookie"));
    const html = await response.text();
    if (!name) return assert.equal(html, "Not found");
    assert.ok(html.includes(`${name}</h1>`));
    for (const secret of [id, employee.id, projectId, first.revisionId, staff.email,
      name === "Primera" ? "Segunda" : "Primera"]) assert.ok(!html.includes(secret));
    return html;
  };
  const save = { ...first, projectId, action: "save", name: "Primera", description: "", media: [] };
  await edit(403, employeeSession, save, { "sec-fetch-site": "cross-site" });
  const image = randomUUID();
  const sample = readFileSync("tests/fixtures/media-7d/red.webp");
  const bucket = await mf.getR2Bucket("MEDIA_BUCKET");
  const internal = `projects/${projectId}/${image}.webp`;
  const hash = createHash("sha256").update(sample).digest("hex");
  const put = bytes => bucket.put(internal, bytes, { httpMetadata: { contentType: "image/webp" },
    sha256: createHash("sha256").update(bytes).digest("hex") });
  await put(sample);
  await run(`INSERT INTO assets(id,project_id,kind,storage_key,public_key,original_name,
    mime_type,size_bytes,sha256,status,uploaded_by) VALUES (?,?,'image',?,'cover.webp','cover.webp',
    'image/webp',?,?,'ready',?)`, image, projectId, internal, sample.length, hash, id);
  const visible = `/media/live/identity-test/${image}.webp`;
  const privateFile = `/media/private/${projectId}/${image}.webp`;
  async function media(status, path = visible, { who = "", method = "GET", range, extra } = {}) {
    const response = await mf.dispatchFetch(origin + path, { method, redirect: "manual",
      headers: { cookie: who, ...(range ? { range } : {}), ...extra } });
    assert.equal(response.status, status, `${method} ${path.split("/")[2]} ${range ?? ""}: ${response.status} != ${status}`);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.ok(!response.headers.has("location") && !response.headers.has("set-cookie"));
    assert.ok(!JSON.stringify([...response.headers]).includes(internal));
    const body = Buffer.from(await response.arrayBuffer());
    if (method === "HEAD" || status >= 400) assert.equal(body.length, 0);
    else {
      assert.equal(response.headers.get("content-type"), "image/webp");
      assert.equal(response.headers.get("content-length"), String(body.length));
      if (status === 200) assert.deepEqual(body, sample);
    }
    return { body, headers: response.headers };
  }
  const saved = await (await edit(200, employeeSession, { ...save,
    media: [{ assetId: image, kind: "image", position: 0, altText: null }] })).json();
  assert.doesNotMatch(await panel(employeeSession), /data-share=|<img class="thumb"/);
  await edit(409, employeeSession, save);
  const publish = version => edit(200, employeeSession, { ...version, projectId, action: "publish" },
    { "x-editor-user": employee.id });
  await preview(null);
  await media(404);
  await media(401, privateFile);
  await media(401, privateFile, { range: "bytes=0-7" });
  await media(401, privateFile, { method: "HEAD", who: "unrelated=1" });
  await media(200, privateFile, { who: employeeSession });
  await media(200, privateFile, { who: admin, method: "HEAD" });
  await media(403, privateFile, { who: admin, extra: { "sec-fetch-site": "cross-site" } });
  await media(404, privateFile.replace(projectId, randomUUID()), { who: admin });
  const live = await (await publish(saved)).json();
  const original = await preview("Primera");
  assert.ok(original.includes(origin + visible) && !original.includes("cover.webp"));
  const full = await media(200);
  const head = await media(200, visible, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String(sample.length));
  assert.equal(head.headers.get("accept-ranges"), "bytes");
  for (const [range, start, end] of [["0-0", 0, 0], ["3-8", 3, 8], ["2-", 2, sample.length - 1],
    ["-4", sample.length - 4, sample.length - 1], ["0-999", 0, sample.length - 1]]) {
    const part = await media(206, visible, { range: `bytes=${range}` });
    assert.equal(part.headers.get("content-range"), `bytes ${start}-${end}/${sample.length}`);
    assert.deepEqual(part.body, sample.subarray(start, end + 1));
  }
  for (const range of ["bytes=4-1", "bytes=0-1,3-4", "bytes=-0", `bytes=${sample.length}-`, "bytes=-"]) {
    const bad = await media(416, visible, { range });
    assert.equal(bad.headers.get("content-range"), `bytes */${sample.length}`);
  }
  await media(200, visible, { range: "bytes=0-1", extra: { "if-range": '"old"' } });
  await media(206, visible, { range: "bytes=0-1", extra: { "if-range": full.headers.get("etag") } });
  await media(404, visible.replace("identity-test", "otro-proyecto"));
  await media(404, visible.replace(".webp", ".png"));
  await media(405, visible, { method: "POST" });
  await bucket.delete(internal);
  await media(404);
  await put(Buffer.alloc(sample.length));
  await media(503);
  await put(sample);
  assert.ok(original === await preview("Primera", admin));
  const draft = await (await edit(200, employeeSession, { projectId, action: "draft", lockVersion: live.lockVersion })).json();
  const changed = await (await edit(200, employeeSession, { ...save, ...draft, name: "Segunda" })).json();
  for (const q of ["SEGUNDA", "identity-test", origin + "/preview/identity-test?utm=x"]) {
    const html = await panel(employeeSession, `?q=${encodeURIComponent(q)}&days=1&status=Con+cambios&owner=${employee.id}`);
    assert.match(html, /data-project="Segunda"/);
    assert.ok(html.includes(`src="${visible}"`));
    assert.ok(html.includes('data-share="/preview/identity-test"'));
  }
  assert.match(await panel(admin, "?status=Publicado"), /Sin proyectos/);
  assert.ok(original === await preview("Primera", admin, "?state=draft"));
  await media(404, privateFile, { who: admin });
  await media(200);
  const burst = Array.from({ length: 12 }, async () => {
    const r = await send(visible, "", undefined, { range: "bytes=0-1" });
    assert.ok([206, 404].includes(r.status));
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), sample.subarray(0, r.status === 206 ? 2 : 0));
  });
  const [second] = await Promise.all([publish(changed).then(r => r.json()), ...burst]);
  await media(404);
  await media(404, visible, { method: "HEAD", who: admin });
  await preview("Segunda", "", `?revisionId=${first.revisionId}`);
  for (const action of ["archive", "unarchive", "restore", "unpublish"]) {
    await edit(403, employeeSession, { action, projectId, lockVersion: second.lockVersion,
      ...(["restore", "unpublish"].includes(action) ? { revisionId: first.revisionId } : {}) });
  }
  const manage = async (action, { lockVersion }, revisionId) =>
    (await edit(200, admin, { action, projectId, lockVersion, revisionId })).json();
  const archived = await manage("archive", second);
  assert.match(await panel(employeeSession), /Sin proyectos/);
  assert.match(await panel(admin, "?view=archived"), /data-project="Segunda"/);
  await preview("Segunda");
  const reopened = await manage("unarchive", archived);
  const restored = await manage("restore", reopened, first.revisionId);
  await preview("Segunda");
  const recovered = await (await publish(restored)).json();
  assert.ok(original === await preview("Primera"));
  const archivedLive = await manage("archive", recovered);
  await media(200);
  await media(404, privateFile, { who: employeeSession });
  const activeLive = await manage("unarchive", archivedLive);
  console.log("OK · invitación, roles, autoría de servidor y publicación/republicación por un empleado");

  const another = await login({ ...staff, email: "changed@gmail.com" });
  await editorTests({ db, check, send, edit, admin, employee: employeeSession, adminId: id, employeeId: employee.id });
  const saveMedia = { ...photoJob, action: "commit" };
  await upload(403, saveMedia, { "x-editor-user": randomUUID() });
  await upload(409, { ...saveMedia, input: { ...photoJob.input, name: "Otro" } });
  const receipt = await (await upload(200, saveMedia)).json();
  assert.deepEqual(await (await upload(200, saveMedia)).json(), receipt);
  assert.equal(await db.prepare("SELECT asset_id FROM revision_assets WHERE revision_id=?")
    .bind(receipt.revisionId).first("asset_id"), photo.assetId);
  await run("CREATE TRIGGER skip_revoke BEFORE DELETE ON session BEGIN SELECT RAISE(IGNORE); END");
  await users(503, admin, change("disable"));
  await check(200, session, another);
  await run("DROP TRIGGER skip_revoke");
  await users(200, admin, change("disable"));
  await check(403, ...await begin(staff));
  await users(200, admin, change("activate"));
  await check(401, session, another);
  await check(401, session, employeeSession);
  await edit(401, employeeSession, create);
  assert.equal(await db.prepare("SELECT published_by FROM project_revisions WHERE state='published' AND project_id=?")
    .bind(projectId).first("published_by"), employee.id);
  await media(401, privateFile, { who: employeeSession });
  await manage("unpublish", activeLive, restored.revisionId);
  await media(404, visible, { range: "bytes=0-1" });
  await media(200, privateFile, { who: admin });
  console.log("OK · GET, HEAD, Range, D1, R2, permisos, concurrencia, histórico, archivo y revocación");
  assert.doesNotMatch(await panel(admin), /data-share=/);
  await check(404, "/admin/share/identity-test", admin);
  await db.batch(Array.from({ length: 52 }, (_, i) =>
    db.prepare("INSERT INTO projects(id,slug,created_by,updated_by) VALUES (?,?,?,?)")
      .bind(randomUUID(), `page-${100 + i}`, id, id)));
  for (const sort of ["modified", "created", "name"]) {
    const names = html => [...html.matchAll(/data-project="([^"]+)"/g)].map(m => m[1]);
    const follow = (html, rel) => panel(admin, html.match(new RegExp(`rel="${rel}" href="/admin/projects([^"]+)"`))[1].replaceAll("&amp;", "&"));
    const first = await panel(admin, `?sort=${sort}&q=page-`);
    const middle = await follow(first, "next");
    const last = await follow(middle, "next");
    assert.deepEqual([first, middle, last].map(h => names(h).length), [25, 25, 2]);
    assert.equal(new Set([first, middle, last].flatMap(names)).size, 52);
    assert.deepEqual(names(await follow(middle, "prev")), names(first));
    if (sort === "name") assert.equal(names(first)[0], "page-100");
  }
  console.log("OK · panel SSR, roles, estados, enlaces, búsqueda, filtros y cursores");
  await preview(null);
  console.log("OK · enlace público D1, archivo, histórico, recuperación y despublicación");
  const active = await login(staff);
  await users(200, admin, change("revoke"));
  await check(401, session, active);
  await check(303, listing, active);
  const beforeRole = await login(staff);
  await users(200, admin, { ...change("role"), role: "admin" });
  await check(401, session, beforeRole);
  const promoted = await login(staff);
  await users(409, admin, change("disable", id));
  await users(409, promoted, { ...change("role"), role: "employee" });
  const race = await Promise.all([[admin, employee.id], [promoted, id]].map(([cookie, userId]) =>
    send("/api/users", cookie, JSON.stringify(change("disable", userId)), { "content-type": "application/json" })));
  const statuses = race.map(r => r.status).sort();
  assert.equal(statuses[0], 200);
  assert.ok([401, 403].includes(statuses[1])); // Antes o después de cargar la sesión de la segunda petición.
  assert.equal(await db.prepare("SELECT count(*) n FROM active_google WHERE role='admin'").first("n"), 1);
  const remaining = race[0].status === 200 ? admin : promoted;
  const forged = remaining.replace(/(session_token=[^.]+\.)./, (_, prefix) =>
    prefix + (remaining.includes(`${prefix}A`) ? "B" : "A"));
  assert.ok(forged !== remaining);
  await check(401, session, forged);
  await check(303, listing, forged);
  await check(303, logout, forged, "");
  await check(200, session, remaining);
  await run("CREATE TRIGGER fail_logout BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT,'failed'); END");
  await check(503, logout, remaining, "");
  await check(200, session, remaining);
  await run("DROP TRIGGER fail_logout");
  await run("CREATE TRIGGER skip_logout BEFORE DELETE ON session BEGIN SELECT RAISE(IGNORE); END");
  await check(503, logout, remaining, "");
  await check(200, session, remaining);
  await run("DROP TRIGGER skip_logout");
  await check(303, logout, remaining, "");
  await check(401, session, remaining);
  assert.equal(await count("session"), 0);
  const expiring = await login(race[0].status === 200 ? {} : staff);
  await run("UPDATE session SET expires_at=1");
  await check(401, session, expiring);
  await check(303, listing, expiring);
  assert.equal(await db.prepare(`SELECT count(*) n FROM account WHERE password IS NOT NULL OR
    access_token IS NOT NULL OR refresh_token IS NOT NULL OR id_token IS NOT NULL OR provider_id!='google'`).first("n"), 0);
  ip++;
  for (let i = 0; i < 5; i++) await check(303, start, ticket, "");
  await check(429, start, ticket, "");
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  console.log("OK · revocación, reactivación, último admin concurrente, logout, expiración y límite persistente");
  // Fallo real de lectura en D1 desechable, sin reservar un slug especial en producción.
  await run("ALTER TABLE projects RENAME TO unavailable_projects");
  await media(503);
  const unavailable = await send("/preview/identity-test");
  assert.equal(unavailable.status, 502);
  assert.equal(await unavailable.text(), "Error al cargar la propuesta. Intenta de nuevo en unos minutos.");
}

try {
  if (!transitioning) execFileSync(resolve("node_modules/.bin/wrangler"),
    ["d1", "migrations", "apply", "DB", "--local", "--config", "wrangler.jsonc", "--persist-to", root],
    { env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  const mf = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    modulesRoot: server,
    modules: [config.main, ...readdirSync(server, { recursive: true })
      .filter(p => p.endsWith(".mjs") && p !== config.main)]
      .map(path => ({ type: "ESModule", path: resolve(server, path) })),
    cf: false, resourcePersistencePath: resolve(root, "v3"),
    d1Databases: { DB: config.d1_databases.find(b => b.binding === "DB").database_id },
    r2Buckets: { MEDIA_BUCKET: "synthetic" },
    bindings: { ...google.bindings, AUTH_ORIGIN: origin, AUTH_GATE: gate, BETTER_AUTH_SECRET: secret(),
      MEDIA_ACCOUNT_ID: transitioning ? "" : account, MEDIA_S3_ENDPOINT: endpoint, MEDIA_BUCKET_NAME: mediaBucket,
      MEDIA_ACCESS_ID: secret(), MEDIA_ACCESS_SECRET: secret(),
      MEDIA_ORIGIN: panel?.local ?? "https://media.example.invalid" },
    outboundService: request => google.respond(request),
  }));
  try {
    const db = await mf.getD1Database("DB");
    if (panel) {
      await panel.serve({ mf, db, google, origin, gate, staff, claims: process.argv.includes("--employee") ? staff : {} });
    } else await exercise(mf, db);
  } finally {
    await mf.dispose();
  }
} finally {
  if (!interactive) rmSync(root, { recursive: true, force: true });
}
