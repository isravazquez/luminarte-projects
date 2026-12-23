import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Solo leer la referencia versionada. Nunca ejecutar la sincronización del sitio principal.
const baseline = "0e9710e37895d09b303de2634c92e3b1505bdf15";
const original = path => execFileSync("git", ["show", `${baseline}:${path}`], { maxBuffer: 8 * 1024 ** 2 });
const files = new Map();
for (const [source, names] of [
  ["three/build", ["three.module.min.js", "three.core.min.js"]],
  ["@google/model-viewer/dist", ["model-viewer-module.min.js", "model-viewer.min.js"]],
  ["@google/model-viewer-effects/dist", ["model-viewer-effects.min.js"]],
]) {
  for (const name of names.flatMap(n => source.startsWith("three") ? [n] : [n, `${n}.map`])) {
    const path = `public/vendor/${name}`;
    const content = readFileSync(`node_modules/${source}/${name}`);
    if (!content.equals(original(path))) throw new Error(`Binario distinto al original: ${name}`);
    files.set(path, content);
  }
}
for (const asset of ["logo.png", "logo.avif", "favicon.ico", "favicon.png"]) {
  files.set(`public/${asset}`, original(`public/${asset}`));
}
for (const path of [
  "layouts/BaseLayout.astro", "styles/global.css", "lib/constants.ts", "lib/whatsapp.ts",
  ...["Header", "Footer", "Analytics", "ModelViewer", "GalleryGrid", "GalleryModal", "ShareButton"]
    .map(name => `components/${name}.astro`),
]) {
  files.set(`src/reference/${path}`, original(`src/${path}`));
}
for (const [path, bytes] of files) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}
console.log("8 artefactos gráficos idénticos; componentes originales restaurados en src/reference.");
