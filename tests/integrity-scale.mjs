import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { video, triangle, png, jpeg, webp, archive } from "./fixtures/media-7d/samples.mjs";
import { MiB, partBytes } from "../src/lib/storage/contracts.ts";

// Cargar los mismos módulos TS dentro de workerd, sin un proxy Node en la ruta de copia.
const root = resolve("src/lib");
const modules = ["storage/verify", "storage/inspect", "storage/glb", "storage/photos", "storage/mp4",
  "storage/usdz", "storage/contracts", "storage/reservations", "db/access", "db/editorial", "admin/document"]
  .map(name => {
    const path = resolve(root, `${name}.ts`);
    return { type: "ESModule", path, contents: stripTypeScriptTypes(readFileSync(path, "utf8")) };
  });
const mf = new Miniflare(convertV4MiniflareOptions({
  name: "integrity-test", inspectorPort: 0, inspectorHost: "127.0.0.1",
  modulesRoot: root, cf: false, r2Buckets: ["B"], compatibilityDate: "2026-12-10",
  compatibilityFlags: ["nodejs_compat"], outboundService: () => new Response(null, { status: 403 }),
  modules: [{ type: "ESModule", path: resolve(root, "benchmark.js"), contents: `
    import { validateObject, promote } from "./storage/verify.ts";
    export default { async fetch(request, { B }) {
      const job = await request.json();
      const source = await B.head(job.original_name);
      let reads = 0, max = 0, bytes = 0;
      const bucket = {
        get(key, options) {
          if (options?.range) {
            reads++;
            max = Math.max(max, options.range.length);
            bytes += options.range.length;
          }
          return B.get(key, options);
        },
        put: B.put.bind(B),
      };
      await validateObject(bucket, source, job);
      const copy = await promote(bucket, source, "final/" + source.key, job.sha256, "test");
      return Response.json({ reads, max, bytes, size: copy.size,
        ok: copy.checksums.toJSON().sha256 === job.sha256 });
    } }
  ` }, ...modules],
}));

// Muestreo del isolate de aplicación, sin contar el proceso de Node ni el emulador de R2.
async function inspector() {
  const url = await mf.getInspectorURL();
  url.protocol = "http:";
  const response = await fetch(new URL("/json/list", url));
  assert.ok(response.ok);
  const targets = await response.json();
  const target = targets.find(t => t.title.endsWith("core:user:integrity-test"));
  const address = new URL(target.webSocketDebuggerUrl);
  assert.equal(address.hostname, "127.0.0.1");
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const waiting = new Map();
  socket.onmessage = event => {
    const { id, result } = JSON.parse(event.data);
    waiting.get(id)?.(result);
    waiting.delete(id);
  };
  return {
    close: () => socket.close(),
    sample: () => new Promise(resolve => {
      const id = ++seq;
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method: "Runtime.getHeapUsage" }));
    }),
  };
}

let monitor;
try {
  const bucket = await mf.getR2Bucket("B");
  monitor = await inspector();
  for (const [name, kind, mime, bytes] of [
    ["x.jpg", "image", "image/jpeg", jpeg], ["x.png", "image", "image/png", png],
    ["x.webp", "image", "image/webp", webp], ["x.usdz", "usdz", "model/vnd.usdz+zip", archive()],
  ]) {
    await bucket.put(name, bytes, { httpMetadata: { contentType: mime } });
    const res = await mf.dispatchFetch("https://benchmark.invalid", { method: "POST", body: JSON.stringify({
      original_name: name, kind, mime_type: mime, size_bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    }) });
    assert.equal(res.status, 200, name);
    assert.ok((await res.json()).ok);
  }
  // MP4 válido con caja free adicional. GLB con BIN extendido sin geometría extra.
  for (const [name, kind, mime, size] of [
    ["large.png", "image", "image/png", 12 * MiB],
    ["large.glb", "model", "model/gltf-binary", 100 * MiB],
    ["large.mp4", "video", "video/mp4", 220 * MiB],
  ]) {
    const part = Buffer.alloc(partBytes);
    const tail = Buffer.alloc(16);
    if (kind === "image") {
      // Chunk privado válido para medir el recorrido completo por CRC sin descomprimir.
      png.copy(part, 0, 0, png.length - 12);
      part.writeUInt32BE(size - png.length - 12, png.length - 12);
      part.write("luMa", png.length - 8);
      const sum = crc32(part.subarray(png.length - 8));
      tail.writeUInt32BE(crc32(Buffer.alloc(size - partBytes - tail.length), sum));
      png.copy(tail, 4, png.length - 12);
    } else if (kind === "model") {
      let bin = size;
      for (let i = 0; i < 3; i++) {
        const header = triangle(m => m.buffers[0].byteLength = bin, size);
        bin = size - header.length + 36;
        header.copy(part);
      }
    } else {
      video.copy(part);
      part.writeUInt32BE(size - video.length, video.length);
      part.write("free", video.length + 4);
    }
    const hash = createHash("sha256");
    let cpu = 0;
    const upload = await bucket.createMultipartUpload(name, { httpMetadata: { contentType: mime } });
    const parts = [];
    for (let p = 0; p < size; p += partBytes) {
      const chunk = part.subarray(0, Math.min(size - p, partBytes));
      if (kind === "image" && p + chunk.length === size) tail.copy(chunk, chunk.length - tail.length);
      const start = process.cpuUsage();
      hash.update(chunk);
      const diff = process.cpuUsage(start);
      cpu += diff.user + diff.system;
      parts.push(await upload.uploadPart(parts.length + 1, chunk));
      if (!p) part.fill(0);
    }
    await upload.complete(parts);
    const sha256 = hash.digest("hex");
    const baseline = await monitor.sample();
    const samples = [baseline];
    const timer = setInterval(() => monitor.sample().then(value => samples.push(value)), 25);
    const start = performance.now();
    let res;
    try {
      res = await mf.dispatchFetch("https://benchmark.invalid", { method: "POST", body: JSON.stringify({
        original_name: name, kind, mime_type: mime, size_bytes: size, sha256,
      }) });
    } finally { clearInterval(timer); }
    samples.push(await monitor.sample());
    assert.equal(res.status, 200);
    const report = await res.json();
    assert.equal(report.size, size);
    assert.ok(report.ok && (kind === "image" ? report.bytes === size : report.max <= MiB && report.bytes < 4096));
    const peak = key => Math.max(...samples.map(sample => sample[key]));
    console.log(name, { ...report, localMs: Math.round(performance.now() - start), nodeHashCpuMs: cpu / 1000,
      samples: samples.length, heap: peak("usedSize"), backing: peak("backingStorageSize"),
      nativeHeap: peak("embedderHeapUsedSize") });
    assert.equal((await bucket.head("final/" + name)).checksums.toJSON().sha256, sha256);
  }
} finally { monitor?.close(); await mf.dispose(); }
