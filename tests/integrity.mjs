import assert from "node:assert/strict";
import { createHash, randomUUID as uuid } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { syntheticActor } from "./actors.mjs";
import { reserve, advance, commit, cancel } from "../src/lib/storage/reservations.ts";
import { verify, validateObject } from "../src/lib/storage/verify.ts";
import { InvalidMedia } from "../src/lib/storage/inspect.ts";
import { receive } from "../src/lib/storage/transfers.ts";
import { editProject } from "../src/lib/db/editorial.ts";
import { jpeg, png, webp, video, animation, triangle, archive } from "./fixtures/media-7d/samples.mjs";

const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, cf: false,
  script: "export default {fetch(){return new Response()}}", d1Databases: ["DB"], r2Buckets: ["MEDIA"],
  outboundService: () => new Response(null, { status: 403 }) }));
const db = await mf.getD1Database("DB"), bucket = await mf.getR2Bucket("MEDIA");
const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const samples = [
  ["image", "image/jpeg", "test.jpg", jpeg], ["image", "image/png", "test.png", png],
  ["image", "image/webp", "test.webp", webp], ["video", "video/mp4", "test.mp4", video],
  ["model", "model/gltf-binary", "test.glb", triangle()], ["usdz", "model/vnd.usdz+zip", "test.usdz", archive()],
];
const put = (key, bytes, contentType) => bucket.put(key, bytes, { httpMetadata: { contentType } });
const inspect = async ([kind, mime, name], bytes) => {
  const source = await put(uuid(), bytes, mime);
  await validateObject(bucket, source, { kind, mime_type: mime, original_name: name, size_bytes: bytes.length });
};
function mutate(data, offset) {
  const copy = Buffer.from(data);
  copy[offset] ^= 1;
  return copy;
}
try {
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
      .map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  let invalid = 0;
  for (const sample of samples) {
    const bytes = sample[3];
    await inspect(sample, bytes);
    for (const bad of [bytes.subarray(0, 1), bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.of(1)]),
      Buffer.alloc(bytes.length), Buffer.from("<svg/>"), mutate(bytes, 0)]) {
      await assert.rejects(inspect(sample, bad), InvalidMedia);
      invalid++;
    }
  }
  const badSlice = Buffer.from(video);
  const start = video.indexOf("mdat") + 4;
  const slice = start + 4 + video.readUInt32BE(start);
  badSlice.fill(0, slice + 5, slice + 19);
  for (const [index, bytes] of [
    [3, badSlice],
    [0, png], [1, mutate(png, 45)], [2, mutate(webp, 8)], [3, mutate(video, video.indexOf("avc1", 100))],
    [3, mutate(video, video.indexOf("url ") + 7)], [3, mutate(video, video.indexOf("stco") + 12)],
    [3, mutate(video, video.indexOf("mdat") + 4)], [3, mutate(video, video.indexOf("avcC") + 12)],
    [4, triangle(m => m.buffers[0].uri = "https://example.invalid/x")],
    [4, triangle(m => m.images = [{ uri: "data:image/png;base64,AA==" }])],
    [4, triangle(m => m.bufferViews[0].byteLength++)], [4, triangle(m => m.nodes[0].children = [0])],
    [4, triangle(m => m.accessors[0].count = 9999999)], [4, triangle(m => m.extensionsRequired = ["UNKNOWN"])],
    [5, archive(animation, "../scene.usda")], [5, archive("PXR-USDC", "scene.usdc")],
    [5, archive(animation + "\n@https://example.invalid/a@")], [5, archive(animation + "\nsubLayers = []")],
    [5, mutate(archive(), 8)], [5, mutate(archive(), 79)], [5, mutate(archive(), 28)],
  ]) {
    await assert.rejects(inspect(samples[index], bytes), InvalidMedia, `Formato ${index}`);
    invalid++;
  }
  console.log("OK · seis formatos, animación USDA y casos rechazados:", invalid);
  // La extensión no exime del control de recursos ni permite accessors huérfanos.
  const draco = "KHR_draco_mesh_compression";
  await assert.rejects(inspect(samples[4], triangle(m => {
    m.extensionsRequired = m.extensionsUsed = [draco];
    delete m.accessors[0].bufferView;
  })), InvalidMedia);
  await assert.rejects(inspect(samples[4], triangle(m => {
    m.extensionsUsed = [draco];
    m.meshes[0].primitives[0].extensions = { [draco]: { bufferView: 0, attributes: { POSITION: 0 } } };
    m.meshes[0].primitives[0].indices = 1;
    m.accessors.push({ bufferView: 0, componentType: 5123, type: "SCALAR", count: 3 });
  })), InvalidMedia);
  await assert.rejects(inspect(samples[3], Buffer.concat([video, Buffer.from("0000000875756964", "hex")])), InvalidMedia);
  // Comprobar el filtro de códec, sin confundir estas etiquetas con un original de iPhone.
  for (const codec of ["hvc1", "hev1"]) {
    const tagged = Buffer.from(video);
    tagged.write(codec, video.indexOf("avc1", 100));
    await assert.rejects(inspect(samples[3], tagged), /media:codec/);
  }
  console.log("OK · rechazo provisional de pistas MP4 etiquetadas hvc1 y hev1");
  // Misma escena animada y texturizada, empaquetada por Apple USD Tools.
  // La exclusión de USDC es provisional: no inferir seguridad por el ZIP o la extensión.
  const packages = name => readFileSync(`tests/fixtures/media-7d/${name}.usdz`);
  await inspect(samples[5], packages("scene-usda"));
  await assert.rejects(inspect(samples[5], packages("missing-usda")), /media:external/);
  for (const name of ["scene-usdc", "missing-usdc"]) {
    await assert.rejects(inspect(samples[5], packages(name)), /media:usd-profile/);
  }
  console.log("OK · USDA con textura interna, referencia ausente y rechazo provisional de USDC");
  const user = uuid();
  await run("INSERT INTO user(id,name,email,status,role) VALUES (?,'Test','media@example.invalid','active','admin')", user);
  const actor = await syntheticActor(db, user);
  const input = files => ({ action: "write", projectId: uuid(), base: null, name: "Test", coverSlot: null,
    richText: { version: 1, lines: [] }, bloom: "auto", files: files.map(([kind, mimeType, originalName, body]) =>
      ({ kind, mimeType, originalName, sizeBytes: body.length, sha256: digest(body) })) });
  const upload = async (row, file, bytes) => {
    await advance(db, actor, row.id, 0, { status: "uploading" });
    await put(`pending/${row.id}`, bytes, file.mimeType);
    await receive(db, actor, bucket, row.id, []);
  };
  const get = id => db.prepare("SELECT status,final_key FROM media_uploads WHERE id=?").bind(id).first();
  const verifyOne = id => verify(db, actor, bucket, id);
  const blocked = input([samples[4], [...samples[5].slice(0, 3), packages("scene-usdc")]]);
  const blockedOp = uuid();
  const [model, binary] = await reserve(db, actor, blockedOp, blocked);
  await upload(model, blocked.files[0], samples[4][3]);
  await verifyOne(model.id);
  await upload(binary, blocked.files[1], packages("scene-usdc"));
  await assert.rejects(verifyOne(binary.id), /media:usd-profile/);
  assert.equal((await get(binary.id)).status, "failed");
  assert.equal(await bucket.head((await get(binary.id)).final_key), null);
  await assert.rejects(commit(db, actor, blockedOp, blocked));
  assert.equal(await db.prepare("SELECT id FROM projects WHERE id=?").bind(blocked.projectId).first(), null);
  await cancel(db, actor, blockedOp);
  const op = uuid(), intent = input(samples);
  const rows = await reserve(db, actor, op, intent);
  for (const [i, row] of rows.entries()) await upload(row, intent.files[i], samples[i][3]);
  await assert.rejects(verify(db, { ...actor, sessionId: uuid() }, bucket, rows[0].id), /access/);
  await run(`CREATE TRIGGER interrupt BEFORE UPDATE ON media_uploads WHEN NEW.status='prepared'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  await assert.rejects(verifyOne(rows[0].id), /interrupted/);
  const first = await get(rows[0].id);
  assert.equal(first.status, "verifying");
  const original = await bucket.head(first.final_key);
  await run("DROP TRIGGER interrupt");
  await verifyOne(rows[0].id);
  assert.equal((await bucket.head(first.final_key)).version, original.version);
  await Promise.all([verifyOne(rows[1].id), verifyOne(rows[1].id)]);
  for (const row of rows) await verifyOne(row.id);
  for (const [i, row] of rows.entries()) {
    const stored = await bucket.get((await get(row.id)).final_key);
    assert.equal(stored.checksums.toJSON().sha256, intent.files[i].sha256);
    assert.deepEqual(Buffer.from(await new Response(stored.body).arrayBuffer()), samples[i][3]);
  }
  const saved = await commit(db, actor, op, intent);
  const projectId = intent.projectId;
  const live = await editProject(db, actor, { ...saved, projectId, action: "publish" });
  await put(`pending/${rows[0].id}`, mutate(jpeg, 10), "image/jpeg");
  assert.equal((await bucket.head(first.final_key)).version, original.version);
  const edit = { ...intent, base: { lockVersion: live.lockVersion, draft: null } };
  const again = uuid();
  const reuse = await reserve(db, actor, again, edit);
  for (const row of reuse) { assert.equal(row.method, "reuse"); await verifyOne(row.id); }
  const revised = await commit(db, actor, again, edit);
  await editProject(db, actor, { ...revised, projectId, action: "publish" });
  assert.equal(await db.prepare("SELECT count(*) n FROM assets").first("n"), 6);
  const copied = { ...intent, projectId: uuid(), copyFrom: projectId,
    files: intent.files.map((f, i) => ({ ...f, sourceId: rows[i].asset_id })) };
  const copyOp = uuid(), copies = await reserve(db, actor, copyOp, copied);
  for (const row of copies) await verifyOne(row.id);
  await commit(db, actor, copyOp, copied);
  assert.equal(await db.prepare("SELECT count(DISTINCT storage_key) n FROM assets").first("n"), 12);
  const attempt = async (mode, bytes = jpeg) => {
    const data = input([samples[0]]);
    if (mode === "digest") data.files[0].sha256 = "0".repeat(64);
    const operation = uuid();
    const [row] = await reserve(db, actor, operation, data);
    await upload(row, data.files[0], bytes);
    const { final_key } = await get(row.id);
    if (mode === "changed") await put(`pending/${row.id}`, mutate(jpeg, 3), "image/jpeg");
    if (mode === "cancel") await cancel(db, actor, operation);
    if (mode === "collision") await put(final_key, png, "image/png");
    const errors = { changed: /replaced/, digest: /digest/, cancel: /conflict/, collision: /conflict/, broken: /structure/ };
    await assert.rejects(verifyOne(row.id), errors[mode]);
    if (mode === "collision") assert.equal((await bucket.head(final_key)).size, png.length);
    else assert.equal(await bucket.head(final_key), null);
    await assert.rejects(commit(db, actor, operation, data));
  };
  for (const mode of ["changed", "digest", "cancel", "collision"]) await attempt(mode);
  await attempt("broken", mutate(jpeg, 0));
  // Sustitución entre la última lectura estructural y la apertura del flujo de promoción.
  const race = input([samples[0]]);
  const [victim] = await reserve(db, actor, uuid(), race);
  await upload(victim, race.files[0], jpeg);
  const substituted = {
    head: key => bucket.head(key),
    async get(key, options) {
      if (!options.range) await put(key, mutate(jpeg, 40), "image/jpeg");
      return bucket.get(key, options);
    },
    put: (...args) => bucket.put(...args),
  };
  await assert.rejects(verify(db, actor, substituted, victim.id), /replaced/);
  assert.equal(await bucket.head((await get(victim.id)).final_key), null);
  const cancelled = input([samples[0]]);
  const stop = uuid(), [pending] = await reserve(db, actor, stop, cancelled);
  await upload(pending, cancelled.files[0], jpeg);
  const interrupted = {
    head: key => bucket.head(key),
    get: (...args) => bucket.get(...args),
    async put(...args) {
      const value = await bucket.put(...args);
      await cancel(db, actor, stop);
      return value;
    },
  };
  await assert.rejects(verify(db, actor, interrupted, pending.id), /conflict/);
  assert.equal((await get(pending.id)).status, "cancelled");
  await assert.rejects(commit(db, actor, stop, cancelled));
  assert.deepEqual((await db.prepare(`SELECT state,count(*) n FROM project_revisions WHERE project_id=?
    GROUP BY state ORDER BY state`).bind(projectId).all()).results,
    [{ state: "historical", n: 1 }, { state: "published", n: 1 }]);
  assert.equal((await bucket.head(first.final_key)).version, original.version);
  assert.deepEqual((await db.prepare("PRAGMA foreign_key_check").all()).results, []);
  console.log("OK · integridad SHA-256, originales, promoción concurrente, rollback, colisión, copia, publicación e histórico");
} finally { await mf.dispose(); }
