import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkTarget } from "./preflight.mjs";
import { select } from "./release.mjs";

export function publication(env) {
  const { action, version } = select(env);
  assert.ok(action === env.RELEASE_ACTION && ["deploy", "recover"].includes(action));
  const { VALIDATION_AUTH_SECRET, VALIDATION_GATE, GOOGLE_CLIENT_SECRET } = env;
  const secrets = { VALIDATION_AUTH_SECRET, VALIDATION_GATE };
  assert.ok(Object.values(secrets).every(s => /^[a-f0-9]{64}$/.test(s)) &&
    VALIDATION_GATE !== VALIDATION_AUTH_SECRET, "Invalid validation secrets");
  if (action === "deploy") {
    assert.ok(GOOGLE_CLIENT_SECRET?.trim() && !Object.values(secrets).includes(GOOGLE_CLIENT_SECRET),
      "Invalid Google secret");
    secrets.GOOGLE_CLIENT_SECRET = GOOGLE_CLIENT_SECRET;
  } else assert.ok(!GOOGLE_CLIENT_SECRET, "Recovery must not receive Google credentials");
  const build = action === "deploy" ? "validation-build" : "legacy-build";
  return { version, secrets, file: resolve(".wrangler", build, "dist/server/wrangler.json") };
}

if (import.meta.main) {
  const { version, secrets, file } = publication(process.env);
  const config = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(config.secrets.required, Object.keys(secrets));
  assert.equal(config.observability.redact_query_string, true);
  assert.equal(await checkTarget(config, process.env), version);
  const dir = mkdtempSync(resolve(process.env.RUNNER_TEMP, "worker-"));
  try {
    const path = resolve(dir, "bindings.json");
    writeFileSync(path, JSON.stringify(secrets), { flag: "wx", mode: 0o600 });
    const env = { ...process.env };
    for (const name of ["VALIDATION_AUTH_SECRET", "VALIDATION_GATE", "GOOGLE_CLIENT_SECRET"]) delete env[name];
    // No emitir diagnósticos crudos de Wrangler con variables o respuestas del proveedor.
    const result = spawnSync(resolve("node_modules/.bin/wrangler"),
      ["deploy", "--config", file, "--secrets-file", path], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    assert.ok(result.status === 0, "Publicación no confirmada; verificar la versión activa antes de reintentar");
    const id = result.stdout.match(/Current Version ID:\s*([a-f0-9-]{36})/i)?.[1];
    assert.ok(id && id !== version, "Comprobar versión publicada en el panel");
    console.log("Versión publicada:", id);
    for (const metric of result.stdout.match(/Total Upload: [\d.]+ KiB \/ gzip: [\d.]+ KiB|Worker Startup Time: [\d.]+ ms/g) ?? []) {
      console.log(metric);
    }
    assert.equal(await checkTarget(config, process.env), id, "Versión activa sin confirmar; no reintentar");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
