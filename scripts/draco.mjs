import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// DRACOLoader pide estos nombres exactos. Usar la variante glTF de Three ya instalada.
export function syncDraco() {
  const out = new URL("../public/vendor/draco/", import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, hash] of Object.entries({
    "draco_decoder.wasm": "a680d927bed9cb864ddbd63521868891af2bfbe755092761b4837487618df8ac",
    "draco_decoder.js": "8625489da79a805f4f2a7d511c3e52d8b4085608a9d2a4d5f4f9de5db0aea04f",
    "draco_wasm_wrapper.js": "8bb2952d2ba7d67e1414f8df819410cb0434a666be53f671fff75f68843d76f6",
  })) {
    const bytes = readFileSync(new URL(`../node_modules/three/examples/jsm/libs/draco/gltf/${name}`, import.meta.url));
    if (createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error(`Draco inesperado: ${name}`);
    writeFileSync(new URL(name, out), bytes);
  }
}
