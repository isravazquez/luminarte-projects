import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// SHA-256 de las distribuciones originales (0e9710e). Validar todo antes de copiar.
const baseline = {
  "model-viewer-effects.min.js": "383e05254a1fff7ca99d83e728ebc91de691b0b450efb1801e128eeed6b950dd",
  "model-viewer-effects.min.js.map": "d98fec39a27c05c00c102b252f318b39083944584b08751ac02a9bf6ff38382a",
  "model-viewer-module.min.js": "ac02bc7e3fcfe0dfe8a781aab15c47b01e649958b869f29e594b45800660a5b3",
  "model-viewer-module.min.js.map": "aec6c373a3f88f51301d7756bbbb2b99b0fe56471de40954f3637104181a4a6f",
  "model-viewer.min.js": "8367184a607fbe07a78b650c0d359e5ebbd96f7e2b22f95f761f559b63430386",
  "model-viewer.min.js.map": "ed148d7d2453cc863da185a54f95a0addce38543b35bbc0159d00927a3b5e1ac",
  "three.core.min.js": "85c74c0fe8f35a348282bc1b2c099aa1e29a0ebf453c9df1c5ba68ea7d6d43f5",
  "three.module.min.js": "7700815c10cddde77e717bc9186f3f9b0fa64034c76622efc5f895459d2c305e",
};

const files = Object.entries(baseline).map(([name, expected]) => {
  const source = name.startsWith("three") ? "three/build"
    : name.startsWith("model-viewer-effects") ? "@google/model-viewer-effects/dist"
    : "@google/model-viewer/dist";
  const bytes = readFileSync(`node_modules/${source}/${name}`);
  if (createHash("sha256").update(bytes).digest("hex") !== expected) {
    throw new Error(`Distribución diferente de la referencia: ${name}`);
  }
  return { name, bytes };
});

mkdirSync("public/vendor", { recursive: true });
for (const { name, bytes } of files) writeFileSync(`public/vendor/${name}`, bytes);
console.log(`${files.length} distribuciones 3D verificadas y sincronizadas.`);
