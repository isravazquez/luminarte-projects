import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";

// Sharp ya se instala con Astro en la copia aislada de la referencia.
const sharp = createRequire(new URL("../.wrangler/original/package.json", import.meta.url))("sharp");
const engine = process.argv.includes("--webkit") ? "webkit" : "chromium";
const dir = `.wrangler/visual-${engine}`;
mkdirSync("comparisons", { recursive: true });
for (const scenario of ["completo", "off", "sin-emision", "mobile"]) {
  const files = ["original", "poc"].map(app => `${dir}/${app}-${scenario}.png`);
  const [a, b] = await Promise.all(files.map(file =>
    sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  assert.deepEqual(a.info, b.info);
  const { width, height } = a.info;
  let changed = 0, absolute = 0;
  for (let i = 0; i < a.data.length; i += 3) {
    let diff = 0;
    for (let j = i; j < i + 3; j++) diff += Math.abs(a.data[j] - b.data[j]);
    if (diff) changed++;
    absolute += diff;
  }
  console.log(scenario, width, height, changed, "píxeles distintos; error medio RGB", absolute / a.data.length);
  await sharp({ create: { width: width * 2, height, channels: 3, background: "#000" } })
    .composite(files.map((input, index) => ({ input, left: width * index, top: 0 })))
    .webp({ lossless: true }).toFile(`comparisons/${engine}-${scenario}.webp`);
}
