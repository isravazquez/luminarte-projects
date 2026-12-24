import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { validationDatabaseId } from "./preflight.mjs";

export const previousVersion = "5cafdca0-e648-4064-847e-54d4ad60e6c7";

// El formulario registrado en main solo conoce initialize_d1. No reutilizarlo para autorizar escrituras.
export function select(env) {
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.GITHUB_REPOSITORY, "isravazquez/luminarte-projects");
  assert.equal(env.GITHUB_REF, "refs/heads/refactor/cloudflare");
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.INITIALIZE_D1, "false");
  assert.equal(env.WORKERS_SUBDOMAIN, "luminarte");
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/);
  if (!env.VALIDATION_OPERATION) return { action: "verify", version: previousVersion };
  const parts = env.VALIDATION_OPERATION.split(":");
  const [action, number, sha, version, backup] = parts;
  assert.ok(["verify", "verify-google", "migrate", "deploy", "recover"].includes(action));
  assert.equal(parts.length, action === "migrate" ? 5 : 4);
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  assert.ok(/^[1-9]\d*$/.test(number) && number === env.GITHUB_RUN_NUMBER && sha === env.GITHUB_SHA,
    "Autorización ajena a esta ejecución");
  assert.ok(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(version));
  if (action === "migrate") {
    assert.equal(version, previousVersion);
    if (backup === "time-travel-only-0003-google") {
      assert.equal(env.RELEASE_ENVIRONMENT, "cloudflare-validation");
      assert.equal(env.D1_DATABASE_ID, validationDatabaseId);
    } else {
      assert.ok(/^[a-f0-9]{64}$/.test(backup), "Falta la huella del respaldo SQL verificado");
    }
  }
  if (action === "recover") assert.notEqual(version, previousVersion);
  return { action, version };
}

export function checkHistory(action, history, expected) {
  const prior = expected.slice(0, -1);
  const before = history.length === prior.length;
  assert.deepEqual(history, before ? prior : expected, "Historial inesperado");
  if (action === "migrate") {
    assert.deepEqual(expected, ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"]);
    assert.ok(before, "0003 ya registrada");
  }
  else if (action !== "verify") assert.ok(!before, "Falta 0003");
  return before;
}

if (import.meta.main) {
  const { action } = select(process.env);
  appendFileSync(process.env.GITHUB_OUTPUT, `action=${action}\n`);
  console.log(`Operación: ${action}`);
}
