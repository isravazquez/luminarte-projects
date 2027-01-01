import assert from "node:assert/strict";
import { createHash, randomUUID as uuid } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { syntheticActor } from "./actors.mjs";
import { advance, cancel, commit, reserve } from "../src/lib/storage/reservations.ts";
import { cleanMedia } from "../src/lib/storage/maintenance.ts";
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
const meta = { httpMetadata: { contentType: "image/png" } };
const user = uuid();
const sha = createHash("sha256").update(png).digest("hex");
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
  const draft = await commit(db, actor, operation, input);
  // Simular solo el efecto de la regla nativa; Miniflare no la ejecuta.
  const { rules } = JSON.parse(readFileSync("validation/r2-lifecycle.json", "utf8"));
  assert.equal(rules.length, 1);
  assert.equal(rules[0].conditions.prefix, "pending/");
  for (const name of ["deleteObjectsTransition", "abortMultipartUploadsTransition"]) {
    assert.deepEqual(rules[0][name].condition, { type: "Age", maxAge: 172800 });
  }
  await bucket.delete(pending);
  const live = await edit({ ...draft, action: "publish" });
  const next = await edit({ ...live, action: "draft" });
  const empty = await edit({ ...next, action: "save", name: "Nuevo", description: "", media: [] });
  assert.equal(await order(final), null); // todavía publicado
  const second = await edit({ ...empty, action: "publish" });
  const queued = await order(final);
  assert.equal(queued.next_check_at - queued.first_unreferenced_at, 604800);
  assert.equal((await cleanMedia(db, bucket)).deleted, 0);
  const fresh = await edit({ ...second, action: "draft" });
  const reattach = { ...fresh, action: "save", name: "Recuperado", description: "",
    media: [{ assetId: sample.id, kind: "image", position: 0, altText: null }] };
  const linked = await edit(reattach);
  assert.equal(await order(final), null);
  // Una orden obsoleta nunca debe imponerse a una referencia vigente.
  await run(`INSERT INTO media_gc(storage_key,asset_id,etag,first_unreferenced_at,next_check_at)
    VALUES (?,?,?,unixepoch()-604801,unixepoch()-1)`, final, sample.id, sha);
  await cleanMedia(db, bucket);
  assert.ok(await bucket.head(final));
  assert.equal((await order(final)).state, "quarantined");
  await run("DELETE FROM media_gc WHERE storage_key=?", final);
  await assert.rejects(edit({ ...linked, action: "delete", confirmed: true }), e => e.code === "conflict");
  const archived = await edit({ ...linked, action: "archive" });
  await cleanMedia(db, bucket);
  assert.ok(await bucket.head(final));
  assert.equal(await order(final), null);
  await assert.rejects(edit({ ...archived, action: "delete" }), e => e.code === "conflict");
  await edit({ ...archived, action: "delete", confirmed: true });
  assert.equal(await first("SELECT id FROM project_revisions WHERE project_id=?", projectId), null);
  assert.ok(await order(final));
  await assert.rejects(edit({ action: "unarchive", lockVersion: archived.lockVersion + 1 }), e => e.code === "conflict");
  await age(final);
  const original = await bucket.head(final);
  await bucket.put(final, png, meta);
  assert.equal((await cleanMedia(db, bucket)).issues, 1);
  assert.ok(await bucket.head(final));
  await bucket.put(final, png, { ...meta, sha256: sha, customMetadata: original.customMetadata });
  const interrupted = {
    head: key => bucket.head(key),
    async delete(keys) { await bucket.delete(keys); throw Error("interrupted"); },
  };
  await assert.rejects(cleanMedia(db, interrupted), /interrupted/);
  assert.equal((await order(final)).state, "deleting");
  assert.equal(await bucket.head(final), null);
  await cleanMedia(db, bucket);
  assert.equal(await order(final), null);
  assert.equal(await first("SELECT id FROM assets WHERE storage_key=?", final), null);

  const abandoned = await upload();
  await cancel(db, actor, abandoned.operation);
  assert.equal((await cleanMedia(db, bucket)).deleted, 0);
  // Recibo terminal anterior al umbral de 48 h.
  const receipt = await first("SELECT * FROM media_uploads WHERE id=?", abandoned.id);
  await run("DELETE FROM media_uploads WHERE id=?", abandoned.id);
  receipt.created_at -= 172801;
  receipt.expires_at -= 172801;
  await run(`INSERT INTO media_uploads (${Object.keys(receipt)}) VALUES (${Object.keys(receipt).map(() => "?")})`,
    ...Object.values(receipt));
  assert.equal((await cleanMedia(db, bucket)).deleted, 1);
  assert.equal(await bucket.head(abandoned.final), null);
  assert.deepEqual((await run("PRAGMA foreign_key_check")).results, []);
  console.log("OK · publicación, referencia recuperada, archivo, eliminación, cuarentena, interrupción y abandono");
} finally {
  await mf.dispose();
}
