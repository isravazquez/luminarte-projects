import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium, webkit } from "playwright";

// Original aislado y build local de Wrangler, ambos con los fixtures de la fase 0.
const engine = process.argv.includes("--webkit") ? "webkit" : "chromium";
const output = `.wrangler/visual-${engine}`;
mkdirSync(output, { recursive: true });
const browser = await (engine === "webkit" ? webkit : chromium).launch({
  headless: process.argv.includes("--headless"),
  ...(engine === "chromium" && { channel: "chromium", args: ["--disable-background-networking"] }),
});
console.log(engine, browser.version());

async function open(port, slug, mobile, fault) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile, isMobile: mobile, deviceScaleFactor: 1, locale: "es-MX",
  });
  page.setDefaultTimeout(20000);
  page.on("pageerror", e => console.log("pageerror", e.message.slice(0, 150)));
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol === "blob:" && url.origin === `http://127.0.0.1:${port}`) return route.continue();
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (fault && url.pathname.endsWith(".glb")) {
      return route.fulfill({ status: fault === "missing" ? 404 : 200, contentType: "model/gltf-binary", body: "broken" });
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    window.trace = [];
    for (const name of ["progress", "before-render", "load", "error"]) {
      document.addEventListener(name, event => {
        if (event.target.localName === "model-viewer") {
          window.trace.push([name, Math.round(performance.now()), event.detail?.totalProgress]);
        }
      }, true);
    }
  });
  await page.bringToFront();
  await page.goto(`http://127.0.0.1:${port}/preview/${slug}`);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.locator("header img").evaluate(img => img.decode());
  return page;
}

async function capture(page, name) {
  // Mismo primer destino del recorrido original; solo completar su interpolación.
  await page.evaluate(async () => {
    const viewer = document.querySelector("model-viewer");
    viewer.jumpCameraToGoal();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.screenshot({ path: `${output}/${name}.png` });
}

async function state(page) {
  return page.evaluate(() => {
    const v = document.querySelector("model-viewer");
    const bloom = document.querySelector("[data-selective-bloom]");
    const canvas = v.shadowRoot.querySelector("canvas");
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return {
      visible: document.visibilityState, loaded: v.loaded, webgl2: !!gl,
      renderer: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
      size: [canvas.width, canvas.height], dimensions: v.getDimensions().toArray?.() ??
        [v.getDimensions().x,v.getDimensions().y,v.getDimensions().z],
      exposure: v.exposure, environment: v.environmentImage, ar: v.arModes, placement: v.arPlacement,
      scale: v.arScale, orbit: v.cameraOrbit, theta: v.getCameraOrbit().theta,
      meshes: bloom.selection.length, strength: bloom.strength, radius: bloom.radius, threshold: bloom.threshold,
      button: document.querySelector("[data-model-bloom-toggle]").getAttribute("aria-hidden"),
      label: document.querySelector("[data-model-progress-label]").textContent,
      overlay: getComputedStyle(document.querySelector("[data-model-loading]")).visibility,
      load: window.trace.find(e => e[0] === "load")?.[1],
    };
  });
}

async function exportUSDZ(page, name) {
  const data = await page.evaluate(async () => {
    const v = document.querySelector("model-viewer");
    const create = URL.createObjectURL;
    let blob;
    URL.createObjectURL = value => {
      if (value.type === "model/vnd.usdz+zip") blob = value;
      return create.call(URL, value);
    };
    try {
      const url = await v.prepareUSDZ();
      URL.revokeObjectURL(url);
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    } finally {
      URL.createObjectURL = create;
    }
  });
  const path = `${output}/${name}.usdz`;
  writeFileSync(path, Buffer.from(data));
  const summary = execFileSync("python3", ["-c", `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    text = z.read(z.namelist()[0]).decode()
    assert "metersPerUnit = 1" in text and 'upAxis = "Y"' in text
    assert ("inputs:emissiveColor" in text) == sys.argv[1].endswith("-completo.usdz")
    print("USDZ", len(z.namelist()), "entradas, emisión:", "inputs:emissiveColor" in text)
`, path], { encoding: "utf8" });
  console.log(name, data.length, summary.trim());
}

try {
  for (const [app, port] of [["original", 4321], ["poc", 8787]]) {
    for (const [slug, mobile] of [["completo", false], ["sin-emision", false], ["completo", true]]) {
      const name = `${app}-${mobile ? "mobile" : slug}`;
      const page = await open(port, slug, mobile);
      try {
        await page.waitForFunction(() => document.querySelector("model-viewer")?.cameraOrbit === "30deg 75deg 105%");
        await capture(page, name);
        const s = await state(page);
        console.log(name, JSON.stringify(s));
        assert.ok(s.webgl2 && s.loaded && s.visible === "visible");
        assert.equal(s.label, "100%");
        assert.equal(s.overlay, "hidden");
        assert.equal(s.environment, "neutral");
        assert.equal(s.exposure, 2.2);
        assert.equal(s.ar, "scene-viewer quick-look");
        assert.equal(s.placement, "wall");
        assert.equal(s.scale, "auto");
        assert.deepEqual(s.dimensions.map(x => Math.round(1000*x)), [1600, 850, 160]);
        assert.ok(Math.abs(s.theta - Math.PI / 6) < 0.001);
        const lit = slug === "completo";
        assert.equal(s.meshes, lit ? 5 : 0);
        assert.equal(s.button, lit ? "false" : "true");
        assert.deepEqual([s.strength, s.radius, s.threshold], [lit ? 0.9 : 0, 0.35, 0.16]);
        if (mobile) {
          const toggle = page.locator("[data-model-touch-toggle]");
          const pointer = () => page.locator("model-viewer").evaluate(v => getComputedStyle(v).pointerEvents);
          assert.equal(await pointer(), "none");
          await toggle.tap();
          assert.notEqual(await pointer(), "none");
          await toggle.tap();
          assert.equal(await pointer(), "none");
        } else {
          if (lit) {
            const toggle = page.locator("[data-model-bloom-toggle]");
            await toggle.click();
            await toggle.evaluate(button => Promise.all(button.getAnimations().map(a => a.finished)).then(() => true));
            await capture(page, `${app}-off`);
            assert.equal((await state(page)).strength, 0);
            await toggle.click();
            assert.equal((await state(page)).strength, 0.9);
            const viewer = page.locator("model-viewer");
            await viewer.hover();
            const radius = await viewer.evaluate(v => v.getCameraOrbit().radius);
            await page.mouse.wheel(0, -180);
            await page.waitForFunction(r => document.querySelector("model-viewer").getCameraOrbit().radius < r - 0.01, radius);
            const box = await viewer.boundingBox();
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2, { steps: 8 });
            await page.mouse.up();
            await page.waitForFunction(() => Math.abs(document.querySelector("model-viewer").getCameraOrbit().theta - Math.PI / 6) > 0.05);
            await page.waitForFunction(() => document.querySelector("model-viewer").cameraOrbit === "-30deg 75deg 105%", null, { timeout: 9000 });
            console.log(name, "OK · zoom, giro y reanudación automática");
            assert.equal(await page.locator("[data-gallery-open]").count(), 3);
            await page.locator("[data-gallery-open]").last().click();
            await page.waitForFunction(() => document.querySelector("[data-gallery-video]").readyState >= 1);
            await page.locator("[data-gallery-video]").evaluate(async video => {
              video.muted = true;
              await video.play();
            });
            await page.waitForFunction(() => document.querySelector("[data-gallery-video]").currentTime > 0.05);
            await page.keyboard.press("Escape");
          }
          await exportUSDZ(page, name);
        }
      } catch (error) {
        console.log(name, await page.evaluate(() => [document.visibilityState, window.trace.slice(-6)]));
        throw error;
      } finally {
        await page.close();
      }
    }
    const empty = await open(port, "fotos", false);
    assert.equal(await empty.locator("model-viewer,script[src*='model-viewer']").count(), 0);
    assert.equal(await empty.locator("[data-gallery-open]").count(), 3);
    await empty.locator("[data-gallery-open]").first().click();
    await empty.locator("[data-gallery-image]").evaluate(img => img.decode());
    await empty.close();
    for (const fault of ["missing", "corrupt"]) {
      const page = await open(port, "solo-modelo", false, fault);
      await page.getByText("No pudimos cargar el modelo 3D.").waitFor();
      await page.close();
    }
    console.log(app, "OK · sin GLB, GLB ausente y dañado");
  }
} finally {
  await browser.close();
}
