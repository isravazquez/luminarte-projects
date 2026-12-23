import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const mode = process.argv[2] ?? "preview";
assert.ok(["dev", "preview"].includes(mode), "Usar dev o preview");
const origin = `http://127.0.0.1:${mode === "dev" ? 4325 : 8787}`;

async function read(path, worker, status = 200) {
  const response = await fetch(origin + path, { redirect: "error" });
  assert.equal(response.status, status, `${path}: se esperaba ${status}, llegó ${response.status}`);
  assert.equal(response.headers.get("x-poc-worker"), worker ? "executed" : null, path);
  if (worker) assert.equal(response.headers.get("x-poc-auth-queries"), "0", path);
  if (path.startsWith("/preview/") && status === 200) {
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  }
  console.log(`${path} ${status} · ${worker ? "Worker" : "estático"}`);
  const body = await response.text();
  assert.doesNotMatch(body, /PRIVADO-1B|privado-1b\.svg/);
  return body;
}

const runtime = JSON.parse(await read("/api/health", true));
assert.deepEqual(runtime, { runtime: "Cloudflare-Workers", assetsBinding: true, database: true });
assert.equal((await read("/probe.txt", false)).trim(), "luminarte-static-asset");
// Astro dev aún renderiza la ruta prerenderizada; el build debe evitar el Worker.
const home = await read("/", mode === "dev");
assert.match(home, /Página estática/);
if (mode === "preview") {
  const css = home.match(/href="(\/_astro\/[^"]+\.css)"/)?.[1];
  const styles = css ? await read(css, false) : home;
  assert.match(styles, /\.bg-slate-950\b/);
}
const requestId = async () => (await read("/ssr", true)).match(/data-request-id="([^"]+)"/)?.[1];
const first = await requestId();
const second = await requestId();
assert.ok(first && second && first !== second, "Se esperaba un HTML nuevo por solicitud");

for (const [slug, model, images, videos] of [
  ["solo-modelo", "/lit.glb", 0, 0],
  ["luminoso", "/lit.glb", 1, 0],
  ["fotos", "ninguno", 3, 0],
  ["video", "ninguno", 0, 1],
  ["completo", "/lit.glb", 2, 1],
  ["vacio", "ninguno", 0, 0],
  ["texto", "ninguno", 0, 0],
  ["galeria", "ninguno", 30, 1],
  ["sin-emision", "/plain.glb", 0, 0],
]) {
  const html = await read(`/preview/${slug}`, true);
  assert.ok(html.includes(`Propuesta LU · ${slug}`), slug);
  assert.equal(html.match(/data-gallery-type="image"/g)?.length ?? 0, images);
  assert.equal(html.match(/data-gallery-type="video"/g)?.length ?? 0, videos);
  const src = html.match(/<model-viewer\b[^>]*\bsrc="([^"]+)"/)?.[1];
  assert.equal(html.includes("/vendor/model-viewer-module.min.js"), model !== "ninguno");
  if (model === "ninguno") {
    assert.equal(src, undefined);
    assert.ok(html.includes("Modelo 3D no disponible"));
  } else {
    assert.match(src, /^\/media\/published-[\da-f-]+\.glb$/);
    const res = await fetch(origin + src, { redirect: "error" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-poc-auth-queries"), "0");
    assert.equal(res.headers.get("content-type"), "model/gltf-binary");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), readFileSync(`../../tests/fixtures/baseline${model}`));
  }
}
await read("/preview/missing", true, 404);
await read("/preview/solo-borrador", true, 404);
await read("/preview/solo-borrador?state=published", true, 404);
assert.match(await read("/preview/completo?state=draft&revisionId=completo-draft", true), /Propuesta LU · completo/);
await read("/preview/error", true, 502);
console.log(`OK · ${mode}`);
