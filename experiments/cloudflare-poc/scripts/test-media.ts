import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import { makeSignature } from "better-auth/crypto";
import { run } from "./https-server.ts";
import { local } from "./local.ts";
import { reconcile } from "./media-gc.ts";
import { files, video } from "./media-fixtures.ts";
import { setupUsers } from "./setup.ts";
import type { Asset } from "../src/media/serve.ts";
import { format } from "../src/media/formats.ts";

const state = mkdtempSync(".wrangler/media-");
const origin = "https://127.0.0.1:8788";
const api = "/api/media";
const project = "media-test";
const sha = (body: Buffer) => createHash("sha256").update(body).digest("hex");
const secret = crypto.randomUUID();
async function fixtureSession(db: D1Database, role: string) {
  const token = crypto.randomUUID();
  await db.prepare("INSERT INTO session(id,token,user_id,expires_at,updated_at) VALUES(?,?,?,?,?)")
    .bind(crypto.randomUUID(), token, `synthetic-${role}`, Date.now() + 3600000, Date.now()).run();
  return `__Secure-better-auth.session_token=${encodeURIComponent(`${token}.${await makeSignature(token, secret)}`)}`;
}
let cookie = "";
let employee = "";
const stored = new Map<string, Asset>();

function http(status: number, method: string, path: string, body?: Buffer, headers: Record<string, string> = {}) {
  return new Promise<{ headers: IncomingHttpHeaders; data: Buffer; digest: string; size: number }>((resolve, reject) => {
    const req = request(origin + path, { method, rejectUnauthorized: false, headers: {
      origin, ...(body && { "content-length": body.length, "x-sha256": sha(body) }), ...headers,
    } }, res => {
      const hash = createHash("sha256");
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        hash.update(chunk);
        size += chunk.length;
        if (size <= 65536) chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode !== status) {
          reject(new Error(`${method} ${path}: ${res.statusCode}, se esperaba ${status}`));
          return;
        }
        resolve({ headers: res.headers, data: Buffer.concat(chunks), digest: hash.digest("hex"), size });
      });
    });
    req.on("error", error => reject(new Error(`${method} ${path}: ${error.message}`)));
    req.setTimeout(90000, () => req.destroy(new Error("Timeout local")));
    // Un archivo excesivo debe rechazarse por Content-Length antes de transferirlo.
    if (status === 413) {
      req.flushHeaders();
      req.once("response", () => req.end());
    } else req.end(body);
  });
}

async function upload(name: string, body: Buffer, status = 201, id = "", extra = {}) {
  const path = `${api}?project=${project}&position=7&name=${name}&id=${id}`;
  const res = await http(status, "PUT", path, body, {
    cookie, "content-type": format(name)?.mime ?? "text/plain", ...extra,
  });
  return JSON.parse(res.data.toString()) as Asset;
}

async function publish(file: Asset, bytes: Buffer) {
  const res = await http(200, "POST", `${api}?id=${file.id}`, undefined, { cookie });
  const shared = JSON.parse(res.data.toString()) as Asset;
  assert.ok(shared.publicKey && shared.publicKey !== file.key);
  const url = `/media/${shared.publicKey}`;
  const head = await http(200, "HEAD", url);
  assert.equal(head.headers["content-type"], file.mime);
  assert.equal(head.headers["content-length"], String(bytes.length));
  assert.match(head.headers["cache-control"]!, /immutable/);
  assert.equal(head.headers["access-control-allow-origin"], "*");
  assert.equal(head.headers["accept-ranges"], "bytes");
  const full = await http(200, "GET", url);
  assert.equal(full.digest, sha(bytes));
  assert.equal(full.headers["x-poc-auth-queries"], "0");
  const part = await http(206, "GET", url, undefined, { range: "bytes=1-15" });
  assert.equal(part.headers["content-range"], `bytes 1-15/${bytes.length}`);
  assert.equal(part.headers["content-length"], "15");
  assert.deepEqual(part.data, bytes.subarray(1, 16));
  const suffix = await http(206, "GET", url, undefined, { range: "bytes=-8" });
  assert.deepEqual(suffix.data, bytes.subarray(-8));
  await http(416, "GET", url, undefined, { range: `bytes=${bytes.length}-` });
  const preflight = await http(204, "OPTIONS", url, undefined, {
    origin: "https://viewer.invalid", "access-control-request-method": "GET", "access-control-request-headers": "range",
  });
  assert.match(preflight.headers["access-control-allow-headers"]!, /Range/);
  return shared;
}

async function interrupted(bytes: Buffer) {
  await new Promise<void>((resolve, reject) => {
    const req = request(`${origin}${api}?project=${project}&name=cut.mp4`, {
      method: "PUT", rejectUnauthorized: false, headers: {
        origin, cookie, "content-type": "video/mp4", "content-length": bytes.length, "x-sha256": sha(bytes),
      },
    }, () => reject(new Error("No se esperaba una respuesta completa")));
    req.on("error", e => { if ((e as NodeJS.ErrnoException).code !== "ECONNRESET") reject(e); });
    req.on("close", resolve);
    req.write(bytes.subarray(0, 256000), () => setTimeout(() => req.destroy(), 150));
  });
}

try {
  const samples = files(state);
  execFileSync("wrangler", ["d1", "migrations", "apply", "DB", "--local", "--persist-to", state]);
  await local(async db => {
    await setupUsers(db);
    cookie = await fixtureSession(db, "admin");
    employee = await fixtureSession(db, "employee");
    await db.batch([
      db.prepare("INSERT INTO projects(id,slug) VALUES (?, 'd1-media')").bind(project),
      db.prepare("INSERT INTO projects(id,slug) VALUES ('draft-only','no-publicado')"),
      db.prepare("INSERT INTO project_revisions(id,project_id,state,name) VALUES ('d','draft-only','draft','Privado')"),
      db.prepare("INSERT INTO project_revisions(id,project_id,state,name) VALUES ('r',?,'published','Local')").bind(project),
      db.prepare(`CREATE TRIGGER fail_media BEFORE INSERT ON assets WHEN NEW.original_name='fail.glb'
        BEGIN SELECT RAISE(ABORT, 'simulated D1 failure'); END`),
    ]);
  }, `${state}/v3`);
  await run(async () => {
    await http(200, "GET", "/files", undefined, { cookie });
    await http(401, "GET", api);
    const glb = samples.get("glb")!;
    await upload("test.glb", glb, 401, "", { cookie: "" });
    await upload("test.glb", glb, 403, "", { cookie: employee });
    await upload("test.glb", glb, 403, "", { origin: "https://other.invalid" });
    await upload("test.txt", glb, 415);
    await upload("test.glb", glb, 415, "", { "content-type": "image/png" });
    await upload("test.png", glb, 415);
    await upload("large.png", Buffer.alloc(13 * 1024 ** 2), 413);
    await upload("bad.glb", glb, 422, "", { "x-sha256": "0".repeat(64) });
    await interrupted(video(samples.get("mp4")!, 1));
    await http(500, "PUT", `${api}?project=${project}&name=fail.glb`, glb, { cookie, "content-type": "model/gltf-binary" });
    assert.deepEqual(JSON.parse((await http(200, "GET", api, undefined, { cookie })).data.toString()), []);
    console.log("OK · autorización, límites, firmas, hash, interrupción y fallo D1");
    for (const [ext, bytes] of samples) {
      const name = `sample.${ext}`;
      const file = await upload(name, bytes);
      assert.equal(file.originalName, name);
      assert.equal(file.position, 7);
      assert.equal(file.uploadedBy, "synthetic-admin");
      assert.equal(file.projectId, project);
      assert.equal(file.mime, format(name)?.mime);
      assert.ok(file.createdAt && !file.key.includes("sample") && !file.key.includes("d1-media"));
      assert.equal(file.size, bytes.length);
      assert.equal(file.sha256, sha(bytes));
      await http(404, "GET", `/media/${file.key}`);
      await http(401, "GET", `${api}?id=${file.id}`);
      const privateFile = await http(200, "GET", `${api}?id=${file.id}`, undefined, { cookie: employee });
      assert.equal(privateFile.headers["cache-control"], "private, no-store");
      assert.equal(privateFile.headers["access-control-allow-origin"], undefined);
      assert.equal(privateFile.digest, sha(bytes));
      await http(403, "POST", `${api}?id=${file.id}`, undefined, { cookie: employee });
      stored.set(ext, await publish(file, bytes));
      console.log("OK · privado, publicación, CORS, HEAD, SHA-256 y Range", ext);
    }
    await upload("duplicate.glb", glb, 409);
    const draft = await http(201, "PUT", `${api}?project=draft-only&name=private.glb`, glb,
      { cookie, "content-type": "model/gltf-binary" });
    const hidden = JSON.parse(draft.data.toString()) as Asset;
    await http(409, "POST", `${api}?id=${hidden.id}`, undefined, { cookie });
    await http(404, "GET", `/media/${hidden.key}`);
    await http(200, "DELETE", `${api}?id=${hidden.id}`, undefined, { cookie });
    const mp4 = samples.get("mp4")!;
    for (const mb of [1, 10, 25, 50, 100]) {
      const bytes = video(mp4, mb);
      const file = await upload("same-name.mp4", bytes);
      const check = await http(200, "GET", `${api}?id=${file.id}`, undefined, { cookie });
      assert.equal(check.size, mb * 1_000_000);
      assert.equal(check.digest, sha(bytes));
      stored.set(`${mb}`, file);
      console.log("OK · MP4", mb, "MB, ida y vuelta");
    }
  }, state, secret);
  await local(async (_, env) => {
    const result = await reconcile(env, Date.now(), true);
    assert.equal(result.orphans.length, 1);
    assert.deepEqual(result.missing, []);
    assert.deepEqual(await reconcile(env, Date.now(), false), { orphans: [], missing: [] });
    console.log("OK · huérfano del fallo D1 eliminado, referencias intactas");
    // Simular pérdida del objeto privado sin borrar su referencia ni la copia pública.
    const image = stored.get("png")!;
    await env.MEDIA_PRIVATE.delete(image.key);
    assert.deepEqual((await reconcile(env, Date.now(), false)).missing, [image.key]);
    await env.MEDIA_PRIVATE.put(image.key, samples.get("png")!, { sha256: image.sha256 });
    assert.deepEqual((await reconcile(env, Date.now(), false)).missing, []);
    console.log("OK · pérdida de objeto R2 detectada y restaurada desde el fixture");
  }, `${state}/v3`);
  await run(async () => {
    const list = await http(200, "GET", api, undefined, { cookie });
    assert.equal(JSON.parse(list.data.toString()).length, stored.size);
    for (const asset of stored.values()) {
      const path = `${api}?id=${asset.id}`;
      const privateCopy = await http(200, "GET", path, undefined, { cookie });
      assert.equal(privateCopy.digest, asset.sha256);
      if (asset.publicKey) {
        const shared = `/media/${asset.publicKey}`;
        assert.equal((await http(200, "GET", shared)).digest, asset.sha256);
        await http(409, "DELETE", path, undefined, { cookie });
        await http(200, "DELETE", path + "&action=unpublish", undefined, { cookie });
        await http(404, "GET", shared);
      }
      if (asset.mime === "model/gltf-binary") {
        const next = readFileSync("../../tests/fixtures/baseline/plain.glb");
        await upload("wrong.png", next, 415, asset.id);
        assert.equal((await http(200, "GET", path, undefined, { cookie })).digest, asset.sha256);
        const replaced = await upload("new.glb", next, 200, asset.id);
        assert.equal(replaced.id, asset.id);
        assert.notEqual(replaced.key, asset.key);
        assert.equal((await http(200, "GET", path, undefined, { cookie })).digest, sha(next));
      }
      await http(200, "DELETE", path, undefined, { cookie });
      await http(404, "GET", path, undefined, { cookie });
    }
    console.log("OK · persistencia, retirada, reemplazo y borrado");
  }, state, secret);
  await local(async (db, env) => {
    assert.equal(await db.prepare("SELECT count(*) FROM assets").first("count(*)"), 0);
    for (const bucket of [env.MEDIA_PRIVATE, env.MEDIA_PUBLIC]) assert.equal((await bucket.list()).objects.length, 0);
  }, `${state}/v3`);
} finally {
  rmSync(state, { recursive: true, force: true });
}
