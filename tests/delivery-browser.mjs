// Solo demo:panel local. Usar el MP4 sintético descrito en PHASE_7F.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "../experiments/cloudflare-poc/node_modules/playwright/index.mjs";

const local = "https://127.0.0.1:4328";
const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, args: ["--enable-unsafe-swiftshader"] });
async function page() {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 960 } });
  await context.route("**/*", route => route.request().url().startsWith(local + "/") ? route.continue() : route.abort());
  const p = await context.newPage();
  p.setDefaultTimeout(20000);
  return p;
}
const files = [
  ...Array.from({ length: 6 }, (_, i) => `tests/panel/public/examples/${i}.webp`),
  "../recorrido.mp4", "tests/fixtures/baseline/lit.glb", "tests/fixtures/media-7d/scene-usda.usdz",
];
try {
  const editor = await page();
  await editor.goto(local + "/login");
  await editor.click("form button");
  await editor.waitForSelector("#rows");
  let slug = process.argv[2];
  if (!slug) {
    await editor.goto(local + "/admin/projects/new");
    await editor.fill("#name", "Prueba de recorrido");
    await editor.setInputFiles("#files", files);
    await editor.waitForFunction(() => document.querySelectorAll("#media .file").length === 9);
    await editor.click("#save");
    await editor.waitForSelector("#publish:enabled");
    await editor.reload();
    await editor.waitForFunction(() => document.querySelectorAll(".thumbnail img").length === 6 &&
      [...document.querySelectorAll(".thumbnail img")].every(image => image.naturalWidth));
    await editor.click("#publish");
    await editor.waitForSelector("#state:text-is('Publicado')");
    slug = (await editor.innerText("#slug")).split("/").pop();
    console.log("Editor", new URL(editor.url()).pathname);
  }
  assert.match(slug, /^[a-z0-9-]+$/);
  console.log("Propuesta", `/preview/${slug}`);
  const p = await page();
  const requests = [];
  p.on("response", r => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/media/")) requests.push([path.split(".").pop(), r.status(),
      r.headers()["content-range"] ?? r.headers()["content-length"]]);
  });
  await p.goto(`${local}/preview/${slug}`, { waitUntil: "domcontentloaded" });
  await p.waitForFunction(() => document.querySelector("model-viewer")?.loaded);
  const model = await p.getAttribute("model-viewer", "src");
  const apple = await p.getAttribute("model-viewer", "ios-src");
  const images = await p.locator('[data-gallery-type="image"]').evaluateAll(nodes => nodes.map(n => n.dataset.gallerySrc));
  const video = await p.getAttribute('[data-gallery-type="video"]', "data-gallery-src");
  assert.equal(images.length, 6);
  await p.click('[data-gallery-type="video"]');
  const player = p.locator("[data-gallery-video]");
  await p.waitForFunction(() => document.querySelector("[data-gallery-video]").readyState >= 2);
  const timings = [];
  for (const time of [25, 2, 30, 7, 19, 1]) {
    const ms = await player.evaluate(async (video, time) => {
      video.muted = true;
      video.pause();
      const start = performance.now();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Sin seeked")), 8000);
        video.addEventListener("seeked", () => { clearTimeout(timer); resolve(); }, { once: true });
        video.currentTime = time;
      });
      if (Math.abs(video.currentTime - time) > 0.2 || video.error) throw Error("Posición incorrecta");
      await video.play();
      return Math.round(performance.now() - start);
    }, time);
    await p.waitForFunction(t => document.querySelector("[data-gallery-video]").currentTime > t + 0.08, time);
    timings.push(ms);
  }
  console.log("Seek + play (ms locales)", timings, "respuestas", requests);
  assert.ok(requests.every(([, status]) => status === 200 || status === 206));
  for (const [i, url] of [...images, video, model, apple].entries()) {
    assert.ok(url.startsWith(`${local}/media/live/${slug}/`));
    const response = await p.request.get(url);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()["cache-control"], "no-store");
    assert.ok((await response.body()).equals(readFileSync(files[i])));
  }
  const headers = (await p.request.head(apple)).headers();
  assert.equal(headers["content-type"], "model/vnd.usdz+zip");
  const bytes = readFileSync(files[6]);
  await Promise.all(Array.from({ length: 16 }, async (_, i) => {
    const offset = i * 2000000;
    const r = await p.request.get(video, { headers: { Range: `bytes=${offset}-${offset + 65535}` } });
    assert.equal(r.status(), 206);
    assert.ok((await r.body()).equals(bytes.subarray(offset, offset + 65536)));
  }));
  console.log("OK · modelo cargado, 9 originales exactos y 16 rangos simultáneos");
} finally {
  await browser.close();
}
