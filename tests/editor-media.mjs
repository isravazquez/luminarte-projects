// Ejecutar solo contra demo:panel en una copia aislada con Playwright experimental.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { triangle, video } from "./fixtures/media-7d/samples.mjs";
import { chromium } from "../experiments/cloudflare-poc/node_modules/playwright/index.mjs";

const local = "https://127.0.0.1:4328";
const dir = mkdtempSync(join(tmpdir(), "editor-media-"));
const fixture = name => `tests/fixtures/media-7d/${name}`;
function model(name) {
  const path = join(dir, name);
  writeFileSync(path, triangle(m => {
    m.asset.generator = name;
    m.materials = [{ emissiveFactor: [1, 0, 0] }];
    m.meshes[0].primitives[0].material = 0;
  }));
  return path;
}
const first = model("uno.glb"), second = model("dos.glb");
const large = join(dir, "grande.mp4");
const size = process.argv.includes("--max") ? 220 : 32;
const bytes = Buffer.alloc(size * 1048576);
video.copy(bytes);
bytes.writeUInt32BE(bytes.length - video.length, video.length);
bytes.write("free", video.length + 4);
writeFileSync(large, bytes);
const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME, args: ["--enable-unsafe-swiftshader"] });
const context = await browser.newContext({ ignoreHTTPSErrors: true });
context.setDefaultTimeout(30000);
await context.route("**/*", r => r.request().url().startsWith(local + "/") ? r.continue() : r.abort());
const p = await context.newPage();
const errors = [];
p.on("pageerror", e => errors.push(e.name));
p.on("dialog", d => d.accept());
const choose = async (selector, files) => {
  const picker = p.waitForEvent("filechooser");
  await p.click(selector);
  await (await picker).setFiles(files);
};
const menu = name => p.click(`[aria-label="Opciones de ${name}"]`);
const select = name => p.click(`#content button:text-is("${name}")`);
const names = () => p.locator("#media .info b").allTextContents();
const saved = () => p.waitForFunction(() => document.querySelector("#state").textContent === "Borrador");
const save = async () => { await p.click("#save"); await saved(); };
let writes = 0;
p.on("request", r => { if (r.method() === "PUT") writes++; });
try {
  await p.goto(local + "/login");
  await p.click("form button");
  await p.waitForSelector("#rows");
  if (size === 32) {
    await p.goto(local + "/admin/projects?view=archived");
    await p.click("#maintenance summary");
    await p.click("#maintenance button:text-is('Simular revisión')");
    await p.waitForSelector("#maintenance [role=status]:text('Simulación sin cambios')");
    await p.click("#maintenance button:text-is('Aplicar un lote')");
    await p.waitForSelector("#maintenance [role=status]:text('Lote aplicado')");
  }
  await p.goto(local + "/admin/projects/new");
  await p.fill("#name", "Prueba multimedia");
  await choose("#drop", fixture("scene-usda.usdz"));
  await p.waitForSelector("#feedback:text('Añade el GLB')");
  await choose("#drop", fixture("clip.mp4"));
  const preview = p.frameLocator('iframe[title="Propuesta privada"]');
  await preview.locator('[data-has-model="no"] [data-gallery-root] video[src^="blob:"]:not([poster])')
    .waitFor({ state: "attached" });
  await choose("#drop", [fixture("scene-usda.usdz"), first, fixture("red.jpg")]);
  await p.waitForSelector(".bloom input:visible");
  await choose("#drop", fixture("red.jpg"));
  await p.waitForSelector("#feedback:text('duplicado')");
  assert.equal((await names()).filter(n => n === "red.jpg").length, 1);
  await p.click(".bloom input:visible");
  await p.evaluate(async () => {
    const source = document.querySelector(".thumbnail img").src;
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.getContext("2d").drawImage(image, 0, 0);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise(resolve => canvas.toBlob(resolve))], "foto.png", { type: "image/png" }));
    document.querySelector("#drop").dispatchEvent(new DragEvent("drop", { dataTransfer: data }));
  });
  await menu("foto.png");
  await select("Mover arriba");
  await p.click('[aria-label="Portada: red.jpg"]');
  assert.equal(writes, 0);
  if (size === 32) {
    await p.route("**/api/media/uploads", r => r.fulfill({ status: 401 }), { times: 1 });
    await p.click("#save");
    await p.waitForSelector("#expired");
    await p.route("**/api/auth/session", r => r.fulfill({
      json: { id: "other", expiresAt: Date.now() + 600000 },
    }), { times: 1 });
    await p.click("#resume-edit");
    await p.waitForSelector("#expired p:text('la cuenta que abrió')");
    await p.click("#resume-edit");
    await p.waitForSelector("#expired", { state: "hidden" });
    assert.equal(await p.inputValue("#name"), "Prueba multimedia");
  }
  await save();
  assert.equal(writes, 5);
  await p.reload();
  await p.waitForSelector("#media .file");
  assert.deepEqual(await names(), ["uno.glb", "scene-usda.usdz", "foto.png", "red.jpg", "clip.mp4"]);
  await p.waitForFunction(() => [...document.querySelectorAll(".thumbnail img")].every(i => i.naturalWidth));
  assert.equal(await p.isChecked(".bloom input"), false);
  assert.equal(await p.getAttribute('[aria-label="Portada: red.jpg"]', "aria-pressed"), "true");
  console.log("OK · selector, arrastre, portada, orden, Bloom y originales tras recarga");
  await menu("uno.glb");
  await choose("#content button:text-is('Sustituir')", second);
  await select("Conservar el USDZ actual");
  await save();
  assert.equal(writes, 6);
  await p.reload();
  await menu("scene-usda.usdz");
  await choose("#content button:text-is('Sustituir')", fixture("scene-usdc.usdz"));
  await p.click("#save");
  await p.waitForSelector("#content p:text('USDA')");
  await select("Volver al editor");
  await p.reload();
  await p.click("#recover button:text-is('Descartar')");
  assert.ok((await names()).includes("scene-usda.usdz"));
  console.log("OK · sustitución, conservación explícita y rechazo de USDC sin pérdida");
  await choose("#drop", large);
  if (size === 220) await p.waitForSelector(".size.heavy");
  await menu("grande.mp4");
  await select("Mover arriba");
  await p.fill("#description", "Recuperar mi propuesta");
  const route = "**/local-put/*";
  await p.route(route, r => r.abort());
  await p.click("#save");
  await p.waitForSelector("#content progress");
  await p.click("#content button:text-is('Cancelar subida')");
  await p.waitForSelector("#feedback:text('cancelada')");
  await p.unroute(route);
  let attempts = 0;
  await p.route(route, r => ++attempts > 2 ? r.fulfill({ status: 503 }) : r.continue());
  await p.click("#save");
  await p.waitForSelector("#content button:text-is('Reintentar')");
  await p.unroute(route);
  await p.reload();
  bytes[bytes.length - 1] = 1;
  writeFileSync(large, bytes);
  await choose("#recover button:text-is('Recuperar')", large);
  await p.waitForSelector("#feedback:text('no coinciden')");
  bytes[bytes.length - 1] = 0;
  writeFileSync(large, bytes);
  await choose("#recover button:text-is('Recuperar')", large);
  await p.waitForSelector("#recover", { state: "hidden" });
  assert.equal(await p.innerText("#description"), "Recuperar mi propuesta");
  const before = writes;
  await save();
  assert.equal(writes - before, Math.ceil(size / 8) - 2);
  assert.deepEqual((await names()).slice(-2), ["grande.mp4", "clip.mp4"]);
  console.log("OK · cancelación, reintentos, rechazo de sustitución y recuperación", size, "MiB", writes - before, "partes restantes");
  const other = await context.newPage();
  await other.goto(p.url());
  await other.fill("#name", "Edición independiente");
  await other.setInputFiles("#files", fixture("red.webp"));
  await p.fill("#name", "Borrador multimedia");
  await save();
  await other.click("#save");
  await other.waitForSelector("#dialog-title:text('El proyecto cambió')");
  const path = p.url();
  await other.click("#content .primary");
  await other.waitForURL(url => url.href !== path);
  await other.waitForSelector("#media .file");
  assert.equal(await other.inputValue("#name"), "Edición independiente");
  assert.equal(await other.locator("#media .file").count(), 7);
  await other.click('[aria-label="Opciones de dos.glb"]');
  const picker = other.waitForEvent("filechooser");
  await other.click("#content button:text-is('Sustituir')");
  await (await picker).setFiles(first);
  await other.click("#content button:text-is('Retirar el USDZ')");
  assert.equal(await other.locator("#media .file").count(), 6);
  await other.click('[aria-label="Opciones de uno.glb"]');
  await other.click("#content button:text-is('Quitar')");
  assert.equal(await other.locator("#media .file").count(), 5);
  await p.reload();
  assert.equal(await p.inputValue("#name"), "Borrador multimedia");
  assert.deepEqual(errors, []);
  console.log("OK · conflicto en dos pestañas y copia independiente", new URL(path).pathname);
  if (process.env.SHOTS) {
    for (const [width, height, theme] of [[1440, 930, "light"], [390, 844, "dark"], [320, 680, "light"]]) {
      await p.setViewportSize({ width, height });
      await p.evaluate(theme => {
        document.documentElement.dataset.theme = theme;
        document.querySelector("#drop").scrollIntoView();
      }, theme);
      assert.ok(await p.evaluate(() => [document.documentElement, document.querySelector(".fields")]
        .every(el => el.scrollWidth <= el.clientWidth)));
      await p.screenshot({ path: join(process.env.SHOTS, `${width}.png`) });
    }
  }
} catch (err) {
  console.error("Estado:", await p.locator("#state,#dialog-title,#content p,#feedback").allTextContents());
  throw err;
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
