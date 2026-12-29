import assert from "node:assert/strict";
import { createHash, randomUUID as uuid } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { syntheticActor } from "./actors.mjs";
import { advance, cancel, commit, reserve } from "../src/lib/storage/reservations.ts";
import { reconcile, maintenanceTimer } from "../src/lib/storage/maintenance.ts";
import { receive } from "../src/lib/storage/transfers.ts";
import { verify } from "../src/lib/storage/verify.ts";
import { editProject } from "../src/lib/db/editorial.ts";
import { png } from "./fixtures/media-7d/samples.mjs";

const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, cf: false,
  script: "export default {fetch(){return new Response()}}", d1Databases: ["DB"], r2Buckets: ["B"],
  outboundService: () => new Response(null, { status: 403 }) }));
const db = await mf.getD1Database("DB"), bucket = await mf.getR2Bucket("B");
const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
const first = (sql, ...args) => db.prepare(sql).bind(...args).first();
const order = key => first("SELECT * FROM media_gc WHERE storage_key=?", key);
const age = key => run(`UPDATE media_gc SET first_unreferenced_at=unixepoch()-604801,
  next_check_at=unixepoch()-1 WHERE storage_key=?`, key);
const apply = { apply: true };
const sweep = { ...apply, task: "sweep" };
const scan = { ...apply, task: "inventory" };
const control = "maintenance/7g.json";
const has = (result, code) => result.events.some(e => e.code === code);
const tick = async options => {
  const result = await reconcile(db, bucket, options);
  assert.ok(!has(result, "interrupted"), JSON.stringify(result.events));
  return result;
};
const meta = { httpMetadata: { contentType: "image/png" } };
const user = uuid();
const sha = createHash("sha256").update(png).digest("hex");
const resetLease = async () => {
  const state = await (await bucket.get(control)).json();
  await bucket.put(control, JSON.stringify({ ...state, until: 0 }), { customMetadata: { purpose: "media-maintenance-v1" } });
};
const wrap = (source, overrides) => new Proxy(source, {
  get(target, prop) { return overrides[prop] ?? target[prop].bind(target); },
});
try {
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
      .map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  await run("INSERT INTO user(id,name,email,status,role) VALUES (?,'Operador','test@example.invalid','active','admin')", user);
  const actor = await syntheticActor(db, user);
  async function upload() {
    const operation = uuid(), projectId = uuid();
    const input = { action: "write", projectId, base: null, name: "Prueba", coverSlot: 0,
      richText: { version: 1, lines: [] }, bloom: "auto", files: [{
        kind: "image", originalName: "privado.png", mimeType: "image/png", sizeBytes: png.length, sha256: sha,
      }] };
    const [row] = await reserve(db, actor, operation, input);
    const pending = `pending/${row.id}`, final = `projects/${projectId}/${row.id}.png`;
    await advance(db, actor, row.id, 0, { status: "uploading" });
    await bucket.put(pending, png, meta);
    await receive(db, actor, bucket, row.id, []);
    await verify(db, actor, bucket, row.id);
    return { id: row.id, pending, final, input, operation, projectId };
  }
  const sample = await upload();
  const { pending, final, input, operation, projectId } = sample;
  const edit = command => editProject(db, actor, { projectId, ...command });
  assert.equal((await tick(scan)).quarantined, 0);
  const draft = await commit(db, actor, operation, input);
  const original = await bucket.get(final);
  const bytes = await original.arrayBuffer();
  const restore = () => bucket.put(final, bytes, { ...meta, sha256: sha, customMetadata: original.customMetadata });
  await bucket.delete(final);
  const lost = await tick(scan);
  assert.ok(has(lost, "missing") && has(lost, "missing-backup"));
  assert.equal(await order(pending), null);
  assert.ok(await first("SELECT * FROM revision_assets WHERE asset_id=?", sample.id));
  await restore();
  const before = (await bucket.head(control)).version;
  assert.equal((await tick({ task: "receipts" })).quarantined, 1);
  assert.equal((await bucket.head(control)).version, before);
  assert.equal(await order(pending), null);
  await tick(scan);
  const job = await order(pending);
  assert.equal(job.next_check_at - job.first_unreferenced_at, 604800);
  assert.equal(await order(final), null);
  assert.equal((await tick(sweep)).deleted, 0);
  await age(pending);
  assert.ok(has(await tick({}), "would-delete"));
  assert.ok(await bucket.head(pending));
  const concurrent = await Promise.all([tick(sweep), tick(sweep)]);
  assert.equal(concurrent.reduce((n, r) => n + r.deleted, 0), 1);
  assert.equal(await bucket.head(pending), null);
  assert.equal(await order(pending), null);
  assert.equal((await tick(sweep)).deleted, 0);
  console.log("OK · pérdida accidental, restauración sintética, dry-run, 7 días y exclusión");

  const live = await edit({ ...draft, action: "publish" });
  await tick(scan);
  const archived = await edit({ action: "archive", lockVersion: live.lockVersion });
  await tick(scan);
  assert.equal(await order(final), null);
  const active = await edit({ action: "unarchive", lockVersion: archived.lockVersion });
  const next = await edit({ action: "write", base: { lockVersion: active.lockVersion, draft: null },
    name: "Cambio", richText: input.richText, media: [], coverId: null, bloom: "auto" });
  await edit({ ...next, action: "publish" });
  await tick(scan);
  assert.equal(await order(final), null);
  assert.ok(await bucket.head(final));
  const removed = await upload();
  const saved = await commit(db, actor, removed.operation, removed.input);
  const change = (version, files) => editProject(db, actor, { action: "write", projectId: removed.projectId,
    base: { lockVersion: version.lockVersion, draft: { revisionId: version.revisionId, editVersion: version.editVersion } },
    name: "Cambio", richText: input.richText, media: files, coverId: null, bloom: "auto" });
  const empty = await change(saved, []);
  await tick(scan);
  await age(removed.pending);
  await tick(sweep);
  await tick(scan);
  assert.ok(await order(removed.final));
  await age(removed.final);
  const relink = await change(empty, [{ assetId: removed.id, kind: "image", position: 0, altText: null }]);
  assert.equal(await order(removed.final), null);
  await tick(sweep);
  assert.ok(await bucket.head(removed.final));
  await change(relink, []);
  await tick(scan);
  assert.ok((await order(removed.final)).next_check_at > Date.now() / 1000);
  await age(removed.final);
  const interrupted = wrap(bucket, {
    async delete(key) { await bucket.delete(key); throw Error("privado.png"); },
  });
  const fault = await reconcile(db, interrupted, sweep);
  assert.ok(has(fault, "interrupted"));
  assert.ok(!JSON.stringify(fault.events).includes("privado"));
  assert.equal((await order(removed.final)).state, "deleting");
  assert.ok(await first("SELECT * FROM assets WHERE id=?", removed.id));
  assert.ok(has(await tick(sweep), "busy"));
  await resetLease();
  assert.equal((await tick(sweep)).recovered, 1);
  assert.equal(await first("SELECT * FROM assets WHERE id=?", removed.id), null);
  console.log("OK · borrador, publicado, archivado, histórico, nueva referencia y corte tras R2");

  const abandoned = await upload();
  await cancel(db, actor, abandoned.operation);
  await tick(scan);
  await age(abandoned.pending);
  const prior = await bucket.head(abandoned.pending);
  await bucket.put(abandoned.pending, png, meta);
  assert.equal((await bucket.head(abandoned.pending)).etag, prior.etag);
  const mismatch = await tick(sweep);
  assert.ok(has(mismatch, "version-changed"));
  assert.ok(await bucket.head(abandoned.pending));
  await age(abandoned.final);
  const broken = wrap(db, { prepare() { throw Error("private"); } });
  assert.ok(has(await reconcile(broken, bucket, sweep), "interrupted"));
  assert.ok(await bucket.head(abandoned.final));
  await resetLease();
  await tick(sweep);
  assert.equal(await bucket.head(abandoned.final), null);
  console.log("OK · ETag idéntico con versión distinta, fallo D1 y promoción abandonada");

  const id = uuid(), key = `pending/${id}`;
  const multipart = await bucket.createMultipartUpload(key);
  await multipart.uploadPart(1, png);
  await run(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,kind,
    original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,status,multipart_id,created_at,expires_at)
    VALUES (?,?,0,?,?,'new','null',?,?,'video','test.mp4','video/mp4',33554432,?,'multipart',?,?,'uploading',?,
      unixepoch()-100,unixepoch()-1)`, id, uuid(), user, projectId, sha, id, sha, key,
    `projects/${projectId}/${id}.mp4`, multipart.uploadId);
  assert.equal((await tick({})).aborted, 1);
  const offline = wrap(bucket, { resumeMultipartUpload() { throw Error("offline"); } });
  assert.ok(has(await reconcile(db, offline, sweep), "interrupted"));
  assert.equal((await first("SELECT status FROM media_uploads WHERE id=?", id)).status, "uploading");
  await resetLease();
  const lostAbort = wrap(bucket, { resumeMultipartUpload() {
    return { async abort() { await multipart.abort(); throw Error("lost response"); } };
  } });
  assert.ok(has(await reconcile(db, lostAbort, sweep), "interrupted"));
  await resetLease();
  assert.equal((await tick(sweep)).expired, 1);
  await assert.rejects(multipart.uploadPart(2, png));
  assert.equal((await tick(sweep)).aborted, 0);
  const verifying = uuid();
  await run(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,kind,
    original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,status,lease_until,created_at,expires_at)
    VALUES (?,?,0,?,?,'new','null',?,?,'image','test.png','image/png',?,?,'put',?,?,'verifying',
      unixepoch()+600,unixepoch()-100,unixepoch()-1)`, verifying, uuid(), user, projectId, sha, verifying,
    png.length, sha, `pending/${verifying}`, `projects/${projectId}/${verifying}.png`);
  await bucket.put(`pending/${verifying}`, png, meta);
  await tick(apply);
  assert.equal((await first("SELECT status FROM media_uploads WHERE id=?", verifying)).status, "verifying");
  assert.equal(await order(`pending/${verifying}`), null);
  console.log("OK · multipart abandonado, aborto interrumpido y reintento");

  for (let i = 0; i < 18; i++) await bucket.put(`unknown/${i}`, png, meta);
  const refs = new Set();
  for (let i = 0; i < 6; i++) {
    const report = await tick(scan);
    for (const event of report.events) if (event.code === "unknown-origin") refs.add(event.ref);
  }
  assert.equal(refs.size, 18);
  assert.equal((await first("SELECT count(*) n FROM media_gc WHERE storage_key LIKE 'unknown/%'")).n, 0);
  assert.deepEqual((await run("PRAGMA foreign_key_check")).results, []);
  const timer = maintenanceTimer(db, bucket);
  const logs = [], info = console.info;
  try {
    console.info = line => logs.push(line);
    for (let i = 0; i < 4; i++) await timer(i * 900000);
  } finally { console.info = info; }
  assert.deepEqual(logs.map(line => JSON.parse(line).task), ["inventory", "sweep", "inventory", "receipts"]);
  assert.ok(logs.every(line => JSON.parse(line).mode === "dry-run" &&
    !/unknown\/|projects\/|privado\.png|pending\/|cursor/.test(line)));
  const unexpected = await bucket.put(control, png, meta);
  assert.ok(has(await reconcile(db, bucket, sweep), "interrupted"));
  assert.equal((await bucket.head(control)).version, unexpected.version);
  console.log("OK · inventario paginado, procedencia desconocida, turnos y registros anónimos");
} finally { await mf.dispose(); }
