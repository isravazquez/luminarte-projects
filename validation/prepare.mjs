import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkWorker, validationConfig } from "./config.mjs";
import { baseline } from "./release.mjs";
import { mediaBucket } from "../src/lib/storage/sign.ts";

// Sólo prepara el paquete. El inventario de la ventana viene del operador,
// separado de las variables de destino y sin secretos ni datos de usuarios.
export function prepare(dist, env, inventory) {
  checkWorker(inventory, env, baseline, true);
  assert.equal(inventory.bucket.objects, 0, "R2 no está vacío");
  const files = readdirSync(dist, { recursive: true, withFileTypes: true });
  assert.ok(!files.some(f => f.isSymbolicLink() || /^(\.env|\.dev\.vars)|\.(pem|sql)$/.test(f.name)),
    "Artefacto inesperado en dist");
  // Sólo en el dist desechable del runner: excluir la configuración de simulación.
  const output = join(dist, "server/wrangler.json");
  const build = JSON.parse(readFileSync(output, "utf8"));
  const config = validationConfig(build, { MEDIA_BUCKET_NAME: mediaBucket, ...env }, inventory);
  writeFileSync(output, JSON.stringify(config, null, 2));
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3, "Uso: node validation/prepare.mjs <inventario.json>");
  prepare("dist", process.env, JSON.parse(readFileSync(process.argv[2], "utf8")));
}
