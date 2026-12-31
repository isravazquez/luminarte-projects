import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fixtureId } from "./scale/proposals.mjs";

// npm run fixtures + npm run dev / npm run preview, en terminales separadas.
const mode = process.argv[2] ?? "preview";
assert.ok(["dev", "preview"].includes(mode));
const origin = `http://127.0.0.1:${mode === "dev" ? 4321 : 8787}`;
const robots = "noindex, nofollow, noarchive";
async function get(path, status = 200) {
  const response = await fetch(origin + path, { redirect: "manual" });
  assert.equal(response.status, status, `${path}: HTTP ${response.status}`);
  return response;
}

assert.match(await (await get("/")).text(), /Propuestas visuales para revisión/);
assert.match(await (await get("/ruta-inexistente", 404)).text(), /Página no encontrada/);
assert.equal((await get("/preview/missing", 404)).headers.get("cache-control"), "no-store");
await get("/preview/error", 404);

for (const [slug, model, photos, videos] of [
  ["solo-modelo", "lit", 0, 0],
  ["luminoso", "lit", 1, 0],
  ["fotos", null, 3, 0],
  ["video", null, 0, 1],
  ["completo", "lit", 2, 1],
  ["vacio", null, 0, 0],
  ["texto", null, 0, 0],
  ["galeria", null, 30, 1],
  ["sin-emision", "plain", 0, 0],
]) {
  const path = `/preview/${slug}`;
  const response = await get(path);
  assert.equal(response.headers.get("x-robots-tag"), robots);
  assert.equal(response.headers.get("cache-control"), "public, no-cache, must-revalidate");
  assert.ok(!response.headers.has("set-cookie"));
  const html = await response.text();
  assert.doesNotMatch(html, /Privado|fixtures@example\.invalid|\/fixtures\//);
  const asset = file => `${origin}/media/live/${slug}/${fixtureId(slug, file)}.${file.split(".").pop().replace("svg", "png")}`;
  const cover = photos ? asset("image-1.svg") : `${origin}/favicon.png`;
  for (const expected of [
    `Propuesta LU · ${slug}</h1>`, `name="robots" content="${robots}"`,
    `rel="canonical" href="${origin}${path}"`, `property="og:url" content="${origin}${path}"`,
    `property="og:image" content="${cover}"`, `name="twitter:image" content="${cover}"`,
    `data-share-url="${origin}${path}"`, `data-project-slug="${slug}"`,
    `property="og:title" content="Propuesta | Propuesta LU · ${slug} | LuminArte"`,
    'data-whatsapp-intent="changes"', 'data-whatsapp-intent="approve"',
  ]) assert.ok(html.includes(expected), `${slug}: ${expected}`);
  const summary = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(summary && summary.length <= 180);
  if (slug === "texto") {
    assert.equal(summary.length, 180);
    assert.ok(html.includes("posición.\nDetalle de montaje:"));
  }
  if (slug === "vacio") assert.ok(summary.startsWith("Revisa la propuesta de Propuesta LU · vacio"));
  assert.ok(!html.includes(`local-${slug}`), "Identificador de la fuente en el HTML");
  if (videos && photos) assert.ok(html.includes(`data-gallery-poster="${cover}"`));
  if (videos && !photos) assert.doesNotMatch(html, /<(?:button|video)\b[^>]*\s(?:data-gallery-)?poster(?:=|\s|>)/);

  const items = Array.from({ length: photos }, (_, i) => asset(`image-${i + 1}.svg`));
  if (videos) items.push(asset("test.mp4"));
  assert.deepEqual(Array.from(html.matchAll(/data-gallery-src="([^"]+)"/g), m => m[1]), items);
  for (const url of items) {
    const response = await fetch(url, { redirect: "error" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("content-type"), url.endsWith(".png") ? "image/png" : "video/mp4");
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, Number(response.headers.get("content-length")));
    if (url.endsWith(".png")) assert.equal(bytes.subarray(1, 4).toString(), "PNG");
  }
  for (const file of ["model-viewer-module.min.js", "model-viewer-effects.min.js", "three.module.min.js"]) {
    assert.equal(html.includes(`/vendor/${file}`), Boolean(model), `${slug}: ${file}`);
  }
  if (model) {
    assert.ok(html.includes(`src="${asset(`${model}.glb`)}"`));
    assert.match(html, /<model-viewer\b[^>]*\bar\b[^>]*ar-modes="scene-viewer quick-look"[^>]*ar-placement="wall"/);
    assert.match(html, /<selective-bloom-effect\b[^>]*strength="0.9"[^>]*radius="0.35"[^>]*threshold="0.16"/);
  } else {
    assert.ok(!html.includes("<model-viewer") && !html.includes("Modelo 3D no disponible"));
    assert.ok(html.includes('data-has-model="no"'));
  }
  console.log(`OK ${slug}`);
}

for (const file of ["lit.glb", "plain.glb", "test.mp4"]) {
  const bytes = readFileSync(`tests/fixtures/baseline/${file}`);
  const slug = file === "plain.glb" ? "sin-emision" : "completo";
  const url = `${origin}/media/live/${slug}/${fixtureId(slug, file)}.${file.split(".").pop()}`;
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), file.endsWith(".glb") ? "model/gltf-binary" : "video/mp4");
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(bytes));
  const range = await fetch(url, { headers: { Range: "bytes=0-15" } });
  assert.equal(range.status, 206);
  assert.ok(Buffer.from(await range.arrayBuffer()).equals(bytes.subarray(0, 16)));
}
for (const file of readdirSync("public/vendor", { recursive: true })) {
  if (!statSync(`public/vendor/${file}`).isFile()) continue;
  const res = await get(`/vendor/${file}`);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(readFileSync(`public/vendor/${file}`)), file);
}
for (const file of ["favicon.png", "favicon.ico", "logo.png", "logo.avif"]) await get(`/${file}`);
if (mode === "preview") {
  const assets = readdirSync("dist/client/_astro");
  const styles = assets.filter(name => name.endsWith(".css"));
  const fonts = assets.filter(name => /^montserrat-latin-\d+-normal\..*\.woff2$/.test(name));
  assert.ok(styles.length && fonts.length >= 4);
  for (const file of [...styles, ...fonts]) {
    const res = await get(`/_astro/${file}`);
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(readFileSync(`dist/client/_astro/${file}`)), file);
  }
}
console.log(`OK ${mode}: rutas, errores, metadatos, multimedia y estáticos`);
