import assert from "node:assert/strict";
import { randomUUID as uuid, createHash, randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { syntheticActor } from "./actors.mjs";
import { reserve, commit } from "../src/lib/storage/reservations.ts";
import { cleanMedia } from "../src/lib/storage/maintenance.ts";
import { authorizeParts, cancelTransfers, receive } from "../src/lib/storage/transfers.ts";
import { MiB, partBytes } from "../src/lib/storage/contracts.ts";
import { signPut } from "../src/lib/storage/sign.ts";
import { cors } from "../validation/config.mjs";

const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: "export default {fetch(){return new Response()}}",
  cf: false, d1Databases: ["DB"], r2Buckets: ["MEDIA"], outboundService: () => new Response(null, { status: 403 }),
}));
const binding = await mf.getD1Database("DB");
const totals = { reads: 0, writes: 0 };
const db = {
  prepare: sql => binding.prepare(sql),
  async batch(statements) {
    const results = await binding.batch(statements);
    for (const { meta } of results) {
      totals.reads += meta.rows_read;
      totals.writes += meta.rows_written;
    }
    return results;
  },
};
const bucket = await mf.getR2Bucket("MEDIA");
const signing = { endpoint: "", bucket: "synthetic", access: uuid(), secret: randomBytes(32).toString("hex") };
const store = { bucket, signing };
const mac = (key, value) => createHmac("sha256", key).update(value).digest();
const hash = data => createHash("sha256").update(data).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
const input = sizes => ({ action: "write", projectId: uuid(), base: null, name: "Prueba", coverSlot: null,
  richText: { version: 1, lines: [] }, bloom: "auto", files: sizes.map((sizeBytes, i) => ({
    kind: "video", mimeType: "video/mp4", originalName: `${i}.mp4`, sizeBytes, sha256: hash(uuid()),
  })) });
const listen = async server => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
const bytes = async request => {
  const buffers = [];
  for await (const chunk of request) buffers.push(chunk);
  return Buffer.concat(buffers);
};
// Verifica la petición HTTP recibida, incluyendo Host y Content-Length reales.
function valid(request, url) {
  const q = url.searchParams;
  const timestamp = q.get("X-Amz-Date");
  if (!timestamp || request.method !== "PUT") return false;
  const date = timestamp.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const time = Date.parse(timestamp.replace(/(....)(..)(..)T(..)(..)(..)Z/, "$1-$2-$3T$4:$5:$6Z")) / 1000;
  const ttl = Number(q.get("X-Amz-Expires"));
  if (ttl > 600 || ttl < 1 || !(time <= now() && time + ttl > now()) ||
    q.get("X-Amz-Credential") !== `${signing.access}/${scope}`) return false;
  const names = q.get("X-Amz-SignedHeaders");
  const headers = names.split(";").map(name => `${name}:${request.headers[name]}\n`).join("");
  const query = url.search.slice(1).split("&").filter(pair => !pair.startsWith("X-Amz-Signature=")).sort().join("&");
  const canonical = `PUT\n${url.pathname}\n${query}\n${headers}\n${names}\nUNSIGNED-PAYLOAD`;
  const key = [date, "auto", "s3", "aws4_request"].reduce(mac, `AWS4${signing.secret}`);
  const signature = mac(key, `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${hash(canonical)}`);
  const actual = Buffer.from(q.get("X-Amz-Signature") ?? "", "hex");
  return actual.length === signature.length && timingSafeEqual(actual, signature);
}

let origin, interrupt = false, attempts = 0, inFlight = 0, peak = 0, offline = false, rejected = 0;
// Correlación solo en memoria. Nunca imprimir rutas, firmas, cabeceras ni IDs de reserva.
const filesByPath = new Map();
function label(url) {
  const file = filesByPath.get(url.pathname);
  return file && { ...file, part: Number(url.searchParams.get("partNumber") ?? 1) };
}
const transport = createServer(async (req, res) => {
  const url = new URL(req.url, signing.endpoint);
  const target = label(url);
  if (target) res.on("close", () => {
    if (!req.complete || !res.writableFinished || res.statusCode >= 400) {
      console.log("loopback", { ...target, method: req.method, complete: req.complete,
        status: res.writableFinished ? res.statusCode : 0 });
    }
  });
  if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
  res.setHeader("Access-Control-Allow-Origin", origin ?? "null");
  res.setHeader("Access-Control-Allow-Methods", cors.allowed.methods.join(","));
  res.setHeader("Access-Control-Allow-Headers", cors.allowed.headers.join(","));
  res.setHeader("Access-Control-Expose-Headers", cors.exposeHeaders.join(","));
  if (req.method === "OPTIONS") return res.writeHead(204).end();
  if (!valid(req, url)) return res.writeHead(403).end();
  if (offline) { rejected++; return res.writeHead(503).end(); }
  const key = url.pathname.slice("/synthetic/".length);
  const upload = url.searchParams.get("uploadId");
  const part = Number(url.searchParams.get("partNumber"));
  peak = Math.max(peak, ++inFlight);
  try {
    const data = await bytes(req);
    if (interrupt && part === 2 && ++attempts === 1) {
      console.log("Corte intencional", target);
      return req.socket.destroy();
    }
    if (!upload && await bucket.head(key)) return res.writeHead(412).end();
    const result = upload ? await bucket.resumeMultipartUpload(key, upload).uploadPart(part, data)
      : await bucket.put(key, data, { httpMetadata: { contentType: req.headers["content-type"] } });
    res.writeHead(200, { ETag: `"${result.etag}"` }).end();
  } catch {
    if (target) console.log("Error del simulador", target);
    res.writeHead(500).end();
  }
  finally { inFlight--; }
});
let app;
try {
  signing.endpoint = await listen(transport);
  for (const file of readdirSync("migrations").filter(f => f.endsWith(".sql")).sort()) {
    await db.batch(readFileSync(`migrations/${file}`, "utf8").split("--> statement-breakpoint")
      .map(s => s.trim()).filter(Boolean).map(s => db.prepare(s)));
  }
  async function user() {
    const id = uuid();
    await db.prepare(`INSERT INTO user(id,name,email,status,role) VALUES (?,'Local',?,'active','employee')`)
      .bind(id, `${id}@example.invalid`).run();
    return syntheticActor(db, id);
  }
  const actor = await user(), other = await user();
  const sign = (id, numbers) => authorizeParts(db, actor, store, id, numbers);
  const put = (ticket, data, url = ticket.url) => fetch(url, { method: "PUT", headers: ticket.headers, body: data });
  const manifest = input([1024, 32 * MiB, 32 * MiB + 1]);
  const op = uuid();
  const [simple, multi, extra] = await reserve(db, actor, op, manifest);
  await assert.rejects(authorizeParts(db, other, store, simple.id, [1]), /conflict/);
  await assert.rejects(sign(simple.id, [1, 1]), /parts/);
  await assert.rejects(sign(multi.id, [5]), /parts/);
  const [ticket] = (await sign(simple.id, [1])).parts;
  assert.equal(new URL(ticket.url).searchParams.get("X-Amz-Expires"), "600");
  const clock = Date.now();
  const shortened = signPut(signing, `pending/${uuid()}`, "video/mp4", 1,
    Math.floor(clock / 1000) + 15, undefined, clock);
  assert.equal(new URL(shortened.url).searchParams.get("X-Amz-Expires"), "15");
  const data = randomBytes(1024);
  assert.equal((await put(ticket, data.subarray(1))).status, 403);
  assert.equal((await put(ticket, data, ticket.url.replace("pending/", "final/"))).status, 403);
  const old = signPut(signing, `pending/${uuid()}`, "video/mp4", 1024, now() - 10, undefined, Date.now() - 610000);
  assert.equal((await put(old, data)).status, 403);
  assert.equal((await put(ticket, data)).status, 200);
  assert.equal((await put(ticket, data)).status, 412);
  const finish = (id, parts = []) => receive(db, actor, bucket, id, parts);
  await Promise.all([finish(simple.id), finish(simple.id)]);
  assert.ok((await sign(simple.id, [1])).received);
  const [a, b] = await Promise.all([sign(multi.id, [1, 2]), sign(multi.id, [3, 4])]);
  const tickets = [...a.parts, ...b.parts];
  assert.equal(new Set(tickets.map(t => new URL(t.url).searchParams.get("uploadId"))).size, 1);
  const parts = [];
  for (const t of tickets) {
    const response = await put(t, Buffer.alloc(partBytes, t.number));
    assert.equal(response.status, 200);
    parts.push({ partNumber: t.number, etag: response.headers.get("etag").replaceAll('"', "") });
  }
  await assert.rejects(finish(multi.id, parts.slice(1)), /parts/);
  await assert.rejects(finish(multi.id, parts.toReversed()), /parts/);
  await db.prepare(`CREATE TRIGGER interrupt BEFORE UPDATE ON media_uploads WHEN NEW.status='verifying'
    BEGIN SELECT RAISE(ABORT,'interrupted'); END`).run();
  await assert.rejects(finish(multi.id, parts), /interrupted/);
  await db.prepare("DROP TRIGGER interrupt").run();
  await finish(multi.id, parts);
  const stored = await bucket.head(`pending/${multi.id}`);
  assert.equal(stored.size, 32 * MiB);
  const sample = await bucket.get(`pending/${multi.id}`, { range: { offset: partBytes, length: 1 } });
  assert.deepEqual(new Uint8Array(await sample.arrayBuffer()), Uint8Array.of(2));
  await assert.rejects(commit(db, actor, op, manifest), e => e.code === "conflict");
  assert.equal(await db.prepare("SELECT count(*) n FROM projects").first("n"), 0);
  const tail = (await sign(extra.id, [5])).parts[0];
  assert.equal((await put(tail, Buffer.alloc(2))).status, 403);
  assert.equal((await put(tail, Buffer.alloc(1))).status, 200);
  await cancelTransfers(db, actor, bucket, op);
  await cancelTransfers(db, actor, bucket, op);
  await assert.rejects(sign(extra.id, [1]), /conflict/);
  assert.equal((await put(tail, Buffer.alloc(1))).status, 500);
  const [bad] = await reserve(db, actor, uuid(), input([100]));
  await sign(bad.id, [1]);
  await bucket.put(`pending/${bad.id}`, "wrong");
  await assert.rejects(finish(bad.id), /mismatch/);
  // R2 real devuelve complete:no_mime,head:ok. Sólo se admite un HEAD
  // válido del mismo objeto, y recibir no equivale a verificar ni publicar.
  for (const size of [32, 220, 500]) {
    const numbers = Array.from({ length: Math.ceil(size / 8) }, (_, i) => i + 1);
    const tags = numbers.map(partNumber => ({ partNumber, etag: `test${partNumber}` }));
    for (const [reason, patch] of [
      [null, {}], ["no_mime", { httpMetadata: {} }], ["mime", { httpMetadata: { contentType: "image/png" } }],
      ["size", { size: 1 }], ["etag", { etag: "changed" }], ["identity", { version: "changed" }],
    ]) {
      const [probe] = await reserve(db, actor, uuid(), input([size * MiB]));
      if (size === 500 && !reason) await assert.rejects(sign(probe.id, [64]), /parts/);
      const signed = await sign(probe.id, [1, numbers.length]);
      assert.equal(signed.parts.at(-1).number, numbers.length);
      const metadata = { key: `pending/${probe.id}`, version: "original", size: size * MiB, etag: "example" };
      let completed = false;
      const probeStore = {
        head: async () => completed ? { ...metadata, httpMetadata: { contentType: "video/mp4" }, ...patch } : null,
        resumeMultipartUpload: () => ({ complete: async () => {
          completed = true;
          return { ...metadata, httpMetadata: {} };
        } }),
      };
      const result = receive(db, actor, probeStore, probe.id, tags);
      if (reason) await assert.rejects(result, /mismatch/);
      else assert.deepEqual(await result, { received: true });
      const state = await db.prepare("SELECT status,error FROM media_uploads WHERE id=?").bind(probe.id).first();
      assert.deepEqual(state, { status: reason ? "failed" : "verifying", error: reason });
    }
  }
  const expired = uuid();
  const dangling = await bucket.createMultipartUpload(`pending/${expired}`);
  await db.prepare(`INSERT INTO media_uploads(id,operation_id,slot,user_id,project_id,mode,base,intent,asset_id,
    kind,original_name,mime_type,size_bytes,sha256,method,pending_key,final_key,created_at,expires_at,status,multipart_id)
    SELECT ?,?,0,user_id,project_id,mode,base,intent,?,kind,original_name,mime_type,size_bytes,sha256,method,?,?,
      unixepoch()-100,unixepoch()-1,'uploading',? FROM media_uploads WHERE id=?`)
    .bind(expired, uuid(), uuid(), dangling.key, uuid(), dangling.uploadId, extra.id).run();
  await assert.rejects(sign(expired, [1]), /conflict/);
  assert.equal((await cleanMedia(db, bucket)).expired, 1);
  assert.equal((await cleanMedia(db, bucket)).expired, 0);
  await dangling.abort(); // R2 aplica el vencimiento nativo fuera de Miniflare.
  const revoked = await user();
  const [privateRow] = await reserve(db, revoked, uuid(), input([12]));
  await db.prepare("DELETE FROM session WHERE id=?").bind(revoked.sessionId).run();
  await assert.rejects(authorizeParts(db, revoked, store, privateRow.id, [1]), /access/);
  console.log("OK · HTTP firmado, tamaño, caducidad, PUT, multipart concurrente, fallo R2→D1, cancelación");

  if (process.argv.includes("--browser")) {
    // Solo en el laboratorio local con Playwright ya instalado para el experimento 1D.
    const { chromium } = await import("playwright");
    const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME });
    try {
      const body = input([32 * MiB - 1, 32 * MiB, 220 * MiB]);
      let count = 0, pause = false;
      const slots = new Map();
      const requested = [];
      app = createServer(async (req, res) => {
        try {
          if (req.url === "/") return res.end("<!doctype html><title>Test</title>");
          if (req.url === "/api/media/uploads") {
            const cmd = JSON.parse((await bytes(req)).toString());
            count++;
            if (cmd.action === "sign") {
              if (pause && cmd.numbers.includes(5)) return res.writeHead(401).end();
              requested.push(...cmd.numbers);
            }
            const value = cmd.action === "reserve" ? await reserve(db, actor, cmd.operation, cmd.input) :
              cmd.action === "sign" ? await sign(cmd.id, cmd.numbers) :
              cmd.action === "cancel" ? await cancelTransfers(db, actor, bucket, cmd.operation) :
              await finish(cmd.id, cmd.parts);
            if (cmd.action === "reserve") value.forEach((row, i) => {
              slots.set(row.id, { index: i, size: cmd.input.files[i].sizeBytes, operation: row.method });
            });
            if (cmd.action === "sign") for (const ticket of value.parts) {
              filesByPath.set(new URL(ticket.url).pathname, slots.get(cmd.id));
            }
            return res.end(JSON.stringify(value));
          }
          if (!["/src/components/admin/editor/transfers.ts", "/src/lib/storage/contracts.ts"].includes(req.url)) {
            return res.writeHead(404).end();
          }
          res.setHeader("Content-Type", "text/javascript");
          res.end(stripTypeScriptTypes(readFileSync("." + req.url, "utf8")));
        } catch { res.writeHead(503).end(); }
      });
      origin = await listen(app);
      const denied = await fetch(signing.endpoint, { method: "OPTIONS", headers: { Origin: "https://other.invalid" } });
      assert.equal(denied.status, 403);
      assert.ok(!denied.headers.has("access-control-allow-origin"));
      const page = await browser.newPage();
      console.log("Entorno", process.platform, process.arch, process.version, browser.version());
      page.on("crash", () => console.log("Chrome: renderer detenido"));
      const cdp = await page.context().newCDPSession(page);
      const pending = new Map();
      cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
        const target = label(new URL(request.url));
        if (target) pending.set(requestId, { ...target, method: request.method });
      });
      cdp.on("Network.loadingFinished", ({ requestId }) => pending.delete(requestId));
      cdp.on("Network.loadingFailed", ({ requestId, errorText, corsErrorStatus, canceled }) => {
        if (pending.has(requestId)) console.log("Chrome", { ...pending.get(requestId),
          network: errorText.match(/^net::ERR_[A-Z_]+/)?.[0] ?? "other",
          cors: corsErrorStatus?.corsError ?? false, canceled: !!canceled });
        pending.delete(requestId);
      });
      await cdp.send("Network.enable", { maxPostDataSize: 0 });
      await page.exposeFunction("reportXHR", (event, size, loaded, status) =>
        console.log("XHR", { event, size, loaded, status, rssMiB: Math.round(process.memoryUsage().rss / MiB) }));
      await page.addInitScript(() => {
        const send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
          if (body instanceof Blob) {
            let loaded = 0;
            this.upload.addEventListener("progress", e => { loaded = e.loaded; });
            for (const event of ["error", "timeout", "abort"]) this.addEventListener(event, () =>
              window.reportXHR(event, body.size, loaded, this.status));
          }
          return send.call(this, body);
        };
      });
      await page.goto(origin);
      interrupt = true;
      totals.reads = totals.writes = 0;
      const opId = uuid();
      const result = await page.evaluate(async ({ input, operation, userId }) => {
        const { transferMedia } = await import("/src/components/admin/editor/transfers.ts");
        const files = input.files.map(f => new Blob([new Uint8Array(f.sizeBytes)]));
        const totals = [];
        let last, events = 0, duplicate = false;
        const options = { files, input, operation, userId, progress: event => {
          totals[event.index] = event.loaded;
          last = event.totalLoaded;
          events++;
        } };
        const task = transferMedia(options);
        try { transferMedia(options); } catch { duplicate = true; }
        await task.result;
        return { totals, last, events, duplicate };
      }, { input: body, operation: opId, userId: actor.userId });
      assert.deepEqual(result.totals, body.files.map(f => f.sizeBytes));
      assert.equal(result.last, 284 * MiB - 1);
      assert.ok(result.duplicate && result.events > 33 && attempts >= 2 && peak <= 2);
      console.log("OK · Chromium, PUT 32 MiB−1, multipart 32/220 MiB, interrupción, progreso",
        result, { count, peak, ...totals });
      interrupt = false;
      requested.length = 0;
      const resume = { input: input([40 * MiB]), operation: uuid(), userId: actor.userId };
      async function browserTask({ input, operation, userId, cancel }) {
        const { transferMedia } = await import("/src/components/admin/editor/transfers.ts");
        const files = [new Blob([new Uint8Array(input.files[0].sizeBytes)])];
        let stopped;
        const job = transferMedia({ input, operation, userId, files, progress(event) {
          if (cancel && event.loaded > 0 && !stopped) stopped = job.cancel();
        } });
        try { await job.result; return 200; }
        catch (error) { await stopped; return error.status ?? error.name; }
      }
      pause = true;
      assert.equal(await page.evaluate(browserTask, resume), 401);
      assert.deepEqual(requested, [1, 2, 3, 4]);
      await page.reload();
      pause = false;
      assert.equal(await page.evaluate(browserTask, resume), 200);
      assert.deepEqual(requested, [1, 2, 3, 4, 5]);
      const stop = { ...resume, input: input([40 * MiB]), operation: uuid(), cancel: true };
      assert.equal(await page.evaluate(browserTask, stop), "AbortError");
      assert.equal(await db.prepare("SELECT status FROM media_uploads WHERE operation_id=?")
        .bind(stop.operation).first("status"), "cancelled");
      offline = true;
      const outage = { ...resume, input: input([256]), operation: uuid() };
      assert.equal(await page.evaluate(browserTask, outage), 503);
      assert.equal(rejected, 4);
      offline = false;
      assert.equal(await page.evaluate(browserTask, outage), 200);
      console.log("OK · pausa 401, recarga, cancelación, tres reintentos y reanudación tras 503");
    } finally { await browser.close(); }
  }
} finally {
  app?.close();
  transport.close();
  await mf.dispose();
}
