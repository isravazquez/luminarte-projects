import assert from "node:assert/strict";
import { randomUUID as uuid, createHash } from "node:crypto";
import { syntheticActor } from "./actors.mjs";
import { editProject } from "../src/lib/db/editorial.ts";
import { MiB, transfer, validateFiles } from "../src/lib/storage/contracts.ts";
import { reserve, advance, commit, expire, purgeReceipts, cancel as cancelGroup } from "../src/lib/storage/reservations.ts";
import { quarantine, claimDeletion, confirmAbsent } from "../src/lib/storage/quarantine.ts";

const mime = { model: "model/gltf-binary", image: "image/jpeg", usdz: "model/vnd.usdz+zip", video: "video/mp4" };
const file = (kind, sizeBytes = 1) => ({ kind, originalName: kind, mimeType: mime[kind], sizeBytes,
  sha256: createHash("sha256").update(uuid()).digest("hex") });
const glb = file("model", 200 * MiB), apple = file("usdz", 200 * MiB);
const files = [apple, glb, file("image", 25 * MiB), file("video", 500 * MiB), file("video", 99 * MiB)];
assert.equal(validateFiles(files), 1024 * MiB);
assert.throws(() => validateFiles([...files, file("image")]), /limit/);
for (const f of files.slice(0, 4)) {
  assert.throws(() => validateFiles([{ ...f, sizeBytes: f.sizeBytes + 1 }]), /limit/);
}
for (const [kind, n] of Object.entries({ image: 40, video: 6, model: 1, usdz: 1 })) {
  const set = Array.from({ length: n }, () => file(kind));
  if (kind === "usdz") set.push(glb);
  validateFiles(set);
  assert.throws(() => validateFiles([...set, file(kind)]), /limit/);
}
assert.throws(() => validateFiles([apple]), /model/);
assert.throws(() => validateFiles([file("image", 0)]), /limit/);
assert.throws(() => validateFiles([glb, glb]), /format/);
assert.equal(transfer(32 * MiB - 1).method, "put");
for (const [size, parts] of [[32, 4], [100, 13], [220, 28], [500, 63]]) {
  assert.deepEqual(transfer(size * MiB), { method: "multipart", parts });
}

export async function storageTests(binding) {
  const metrics = {};
  let phase = "setup";
  const db = {
    prepare: sql => binding.prepare(sql),
    async batch(statements) {
      assert.ok(statements.length <= 50);
      const results = await binding.batch(statements);
      for (const { meta } of results) {
        const totals = metrics[phase] ??= { reads: 0, writes: 0 };
        totals.reads += meta.rows_read;
        totals.writes += meta.rows_written;
      }
      return results;
    },
  };
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const first = (sql, ...args) => db.prepare(sql).bind(...args).first();
  const user = uuid();
  await run("INSERT INTO user(id,name,email,role,status) VALUES (?,'Local','media@example.invalid','admin','active')", user);
  const actor = await syntheticActor(db, user);
  const projectId = uuid(), op = uuid();
  const input = { action: "write", projectId, base: null, name: "Modelo", files, coverSlot: 2,
    richText: { version: 1, lines: [] }, bloom: "off" };
  const start = (operation = op, data = input) => reserve(db, actor, operation, data);
  phase = "reserve5";
  const rows = await start();
  phase = "retry";
  assert.deepEqual(await start(), rows);
  phase = "misc";
  await assert.rejects(start(op, { ...input, name: "Distinta" }), /conflict/);
  await assert.rejects(reserve(db, { ...actor, sessionId: uuid() }, op, input), /access/);
  await assert.rejects(commit(db, actor, op, input), e => e.code === "conflict");
  assert.equal(await first("SELECT id FROM projects WHERE id=?", projectId), null);
  const prepare = async row => {
    let version = row.version;
    if (row.method !== "copy") {
      const change = { status: "uploading", multipartId: row.method === "multipart" ? uuid() : undefined };
      const uploaded = await advance(db, actor, row.id, version, change);
      assert.deepEqual(await advance(db, actor, row.id, version++, change), uploaded);
    }
    await advance(db, actor, row.id, version++, { status: "verifying" });
    await advance(db, actor, row.id, version, { status: "prepared", etag: uuid() });
  };
  for (const row of rows) await prepare(row);
  const key = (await first("SELECT final_key FROM media_uploads WHERE id=?", rows[0].id)).final_key;
  assert.equal(await quarantine(db, key, "test"), null);
  await run(`CREATE TRIGGER interrupted BEFORE UPDATE ON media_uploads WHEN NEW.status='committed'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  await assert.rejects(commit(db, actor, op, input), e => String(e.cause).includes("interrupted"));
  assert.equal(await first("SELECT id FROM projects WHERE id=?", projectId), null);
  await run("DROP TRIGGER interrupted");
  phase = "confirm5";
  const saved = await commit(db, actor, op, input);
  phase = "receipt";
  assert.deepEqual(await commit(db, actor, op, input), saved);
  phase = "misc";
  const edit = command => editProject(db, actor, { projectId, ...command });
  const pair = revision => first("SELECT asset_id,model_asset_id FROM revision_assets WHERE revision_id=? AND kind='usdz'", revision);
  const expected = { asset_id: rows[0].asset_id, model_asset_id: rows[1].asset_id };
  assert.deepEqual(await pair(saved.revisionId), expected);
  const live = await edit({ ...saved, action: "publish" });
  const copied = { ...input, projectId: uuid(), copyFrom: projectId,
    files: files.map((f, i) => ({ ...f, sourceId: rows[i].asset_id })) };
  const copyOp = uuid(), copies = await start(copyOp, copied);
  for (const row of copies) { assert.equal(row.method, "copy"); await prepare(row); }
  const copy = await commit(db, actor, copyOp, copied);
  assert.deepEqual(await pair(copy.revisionId), { asset_id: copies[0].asset_id, model_asset_id: copies[1].asset_id });
  assert.notEqual(copies[0].asset_id, expected.asset_id);
  const withdrawn = await edit({ ...live, action: "unpublish", revisionId: saved.revisionId });
  assert.deepEqual(await pair(withdrawn.revisionId), expected);
  const second = await edit({ ...withdrawn, action: "publish" });
  const archived = await edit({ ...second, action: "archive" });
  const removed = await edit({ ...archived, action: "unpublish", revisionId: withdrawn.revisionId });
  assert.equal(removed.revisionId, null);
  const restored = await edit({ ...removed, action: "unarchive" });
  assert.deepEqual(await pair(restored.revisionId), expected);
  const base = { lockVersion: restored.lockVersion, draft: { revisionId: restored.revisionId, editVersion: restored.editVersion } };
  const reuse = { ...input, base };
  const reused = await start(uuid(), reuse);
  assert.ok(reused.every((row, i) => row.method === "reuse" && row.asset_id === rows[i].asset_id));
  const replace = { ...reuse, files: [apple, file("model")], coverSlot: null };
  const swap = uuid(), replacement = await start(swap, replace);
  await prepare(replacement[1]);
  await assert.rejects(commit(db, actor, swap, replace), e => e.code === "conflict");
  const keep = { ...replace, files: [{ ...apple, keepWithNewModel: true }, replace.files[1]] };
  const change = uuid(), kept = await start(change, keep);
  await prepare(kept[1]);
  const current = await commit(db, actor, change, keep);
  assert.equal((await pair(current.revisionId)).model_asset_id, kept[1].asset_id);
  assert.deepEqual(await pair(saved.revisionId), expected);
  const empty = await edit({ ...current, action: "save", name: "Vacío", description: "", media: [] });
  assert.equal(await pair(empty.revisionId), null);
  assert.equal(await quarantine(db, key, "old"), null);
  const bad = `INSERT INTO revision_assets(revision_id,project_id,asset_id,kind,position,model_asset_id)
    VALUES (?,?,?,'usdz',0,?)`;
  for (const model of [null, rows[1].asset_id, copies[1].asset_id]) {
    await assert.rejects(run(bad, empty.revisionId, projectId, rows[0].asset_id, model), /invalid USDZ/);
  }
  await run("INSERT INTO revision_assets VALUES (?,?,?,'image',0,NULL,NULL)", empty.revisionId, projectId, rows[2].asset_id);
  await assert.rejects(run(bad, empty.revisionId, projectId, rows[0].asset_id, rows[2].asset_id), /invalid USDZ/);
  const orphan = kept[1].asset_id;
  const object = (await first("SELECT storage_key FROM assets WHERE id=?", orphan)).storage_key;
  const attach = () => run("INSERT INTO revision_assets VALUES (?,?,?,'model',0,NULL,NULL)", empty.revisionId, projectId, orphan);
  const age = () => run(`UPDATE media_gc SET first_unreferenced_at=unixepoch()-604801,
    next_check_at=unixepoch()-1 WHERE storage_key=?`, object);
  assert.ok(await quarantine(db, object, "v1"));
  assert.equal(await claimDeletion(db, object, "v1", 0), null);
  await attach();
  assert.equal(await first("SELECT * FROM media_gc WHERE storage_key=?", object), null);
  await run("DELETE FROM revision_assets WHERE asset_id=?", orphan);
  assert.ok(await quarantine(db, object, "v1"));
  await age();
  assert.equal(await claimDeletion(db, object, "changed", 0), null);
  const [claim, link] = await Promise.allSettled([claimDeletion(db, object, "v1", 0), attach()]);
  assert.equal(claim.status, "fulfilled");
  assert.equal(Boolean(claim.value), link.status === "rejected");
  if (!claim.value) {
    await run("DELETE FROM revision_assets WHERE asset_id=?", orphan);
    await quarantine(db, object, "v1");
    await age();
    assert.ok(await claimDeletion(db, object, "v1", 0));
  }
  await assert.rejects(attach(), /conflict/);
  assert.equal(await claimDeletion(db, object, "v1", 0), null);
  await confirmAbsent(db, object, "changed", 1);
  assert.ok(await first("SELECT * FROM assets WHERE id=?", orphan));
  await confirmAbsent(db, object, "v1", 1);
  await confirmAbsent(db, object, "v1", 1);
  assert.equal(await first("SELECT * FROM assets WHERE id=?", orphan), null);
  const cancel = uuid(), cancelled = { ...input, projectId: uuid() };
  const pending = await start(cancel, cancelled);
  await advance(db, actor, pending[0].id, 0, { status: "cancelled" });
  await assert.rejects(advance(db, actor, pending[0].id, 1, { status: "uploading", multipartId: uuid() }), /conflict/);
  await assert.rejects(commit(db, actor, cancel, cancelled), e => e.code === "conflict");
  assert.equal(await cancelGroup(db, actor, cancel), 4);
  assert.equal(await cancelGroup(db, actor, cancel), 0);
  assert.equal(await cancelGroup(db, actor, op), 0);
  const interrupted = uuid();
  await run(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,kind,
    original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,status,lease_until,expires_at)
    SELECT ?,?,0,user_id,project_id,mode,base,intent,?,'image','x','image/jpeg',1,sha256,'put',?,?,
      'verifying',unixepoch()-1,unixepoch()+100 FROM media_uploads WHERE id=?`,
    interrupted, uuid(), uuid(), uuid(), uuid(), pending[0].id);
  await advance(db, actor, interrupted, 0, { status: "verifying" });
  await assert.rejects(advance(db, actor, interrupted, 0, { status: "prepared", etag: "stale" }), /conflict/);
  await advance(db, actor, interrupted, 1, { status: "prepared", etag: "new" });
  await run(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,kind,
    original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,created_at,expires_at)
    SELECT ?,?,0,user_id,project_id,mode,base,intent,?,'image','x','image/jpeg',1,sha256,'put',?,?,
      unixepoch()-100,unixepoch()-1 FROM media_uploads WHERE id=?`, uuid(), uuid(), uuid(), uuid(), uuid(), pending[0].id);
  assert.equal((await expire(db)).meta.changes, 1);
  assert.equal((await expire(db)).meta.changes, 0);
  assert.equal((await purgeReceipts(db)).meta.changes, 0);
  const many = [...Array.from({ length: 40 }, () => file("image")),
    ...Array.from({ length: 6 }, () => file("video")), glb, apple];
  const large = { ...input, projectId: uuid(), files: many };
  const raceId = uuid();
  const [a, b] = await Promise.all([start(raceId, large), start(raceId, large)]);
  assert.equal(a.length, 48);
  assert.deepEqual(a, b);
  await advance(db, actor, a[0].id, 0, { status: "failed" });
  await assert.rejects(advance(db, actor, a[0].id, 1, { status: "uploading" }), /conflict/);
  const bytes = async () => (await run("SELECT 1")).meta.size_after;
  await assert.rejects(start(uuid(), { ...large, projectId: uuid() }), /conflict/);
  const operators = [];
  for (let i = 0; i < 40; i++) {
    const operator = uuid();
    await run("INSERT INTO user(id,name,email,role,status) VALUES (?,'Local',?,'employee','active')",
      operator, `${operator}@example.invalid`);
    operators.push(await syntheticActor(db, operator));
  }
  const initial = await bytes();
  for (const operator of operators) await reserve(db, operator, uuid(), { ...large, projectId: uuid() });
  const reserved = await bytes();
  const capture = {
    prepare(sql) {
      return { bind: (...args) => ({ first: async () => {
        const plan = (await run(`EXPLAIN QUERY PLAN ${sql}`, ...args)).results.map(r => r.detail);
        for (const index of ["upload_pending", "upload_final", "upload_source", "asset_references"]) {
          assert.ok(plan.some(step => step.includes(index)), plan.join("\n"));
        }
        const { meta } = await run(sql, ...args);
        console.log("Cuarentena con >1000 reservas", meta.rows_read, meta.rows_written);
      } }) };
    },
  };
  await quarantine(capture, "pending/test", "v1");
  await run(`INSERT INTO media_gc(storage_key,etag,first_unreferenced_at,next_check_at)
    SELECT 'pending/'||lower(hex(randomblob(16))),'v1',unixepoch(),unixepoch()+604800
    FROM media_uploads LIMIT 1000`);
  console.log("Crecimiento en bytes · 1920 reservas / 1000 cuarentenas", reserved - initial, await bytes() - reserved);
  delete metrics.misc;
  console.log("OK · reservas, confirmación, copia, USDZ histórico y exclusión de limpieza", metrics);
}
