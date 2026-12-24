import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { select, checkHistory, previousVersion } from "./release.mjs";
import { publication } from "./publish.mjs";

const env = {
  GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "isravazquez/luminarte-projects",
  GITHUB_REF: "refs/heads/refactor/cloudflare", GITHUB_EVENT_NAME: "workflow_dispatch",
  INITIALIZE_D1: "false", WORKERS_SUBDOMAIN: "luminarte", GITHUB_SHA: "a".repeat(40),
  GITHUB_RUN_NUMBER: "53", GITHUB_RUN_ATTEMPT: "1",
};
const ticket = `53:${env.GITHUB_SHA}:${previousVersion}`;
const fixtureDigest = createHash("sha256").update("SELECT 1;").digest("hex");
const migrate = `migrate:${ticket}:${fixtureDigest}`;

test("Time Travel solo por autorización explícita para 0003 en la D1 de validación", () => {
  const marker = "time-travel-only-0003-google";
  const validation = { ...env, RELEASE_ENVIRONMENT: "cloudflare-validation",
    D1_DATABASE_ID: "bdefdd6b-bce5-4d08-b49c-b429d783aec0" };
  const operation = `migrate:${ticket}:${marker}`;
  assert.equal(select(validation).action, "verify");
  assert.equal(select({ ...validation, VALIDATION_OPERATION: operation }).action, "migrate");
  for (const overrides of [
    { RELEASE_ENVIRONMENT: "cloudflare-production" }, { RELEASE_ENVIRONMENT: undefined },
    { D1_DATABASE_ID: crypto.randomUUID() }, { D1_DATABASE_ID: undefined },
    { GITHUB_REF: "refs/heads/main" }, { GITHUB_RUN_ATTEMPT: "2" }, { GITHUB_RUN_NUMBER: "54" },
    { GITHUB_SHA: "c".repeat(40) }, { INITIALIZE_D1: "true" },
    { VALIDATION_OPERATION: `migrate:${ticket}:` }, { VALIDATION_OPERATION: `${operation}:extra` },
    { VALIDATION_OPERATION: operation.replace("0003", "0004") },
    { VALIDATION_OPERATION: operation.replace(previousVersion, crypto.randomUUID()) },
    { VALIDATION_OPERATION: `deploy:${ticket}:${marker}` },
  ]) assert.throws(() => select({ ...validation, VALIDATION_OPERATION: operation, ...overrides }));
  const prior = ["0000_baseline.sql", "0001_auth.sql"];
  assert.throws(() => checkHistory("migrate", prior, [...prior, "0004_other.sql"]));
});
test("publicación aislada: no admite migración ni incluye credenciales Google al recuperar", () => {
  const base = { ...env, VALIDATION_AUTH_SECRET: "a".repeat(64), VALIDATION_GATE: "b".repeat(64) };
  const deploy = { ...base, VALIDATION_OPERATION: `deploy:${ticket}`, RELEASE_ACTION: "deploy" };
  const recovery = { ...base, VALIDATION_OPERATION: `recover:53:${env.GITHUB_SHA}:${crypto.randomUUID()}`, RELEASE_ACTION: "recover" };
  assert.throws(() => publication({ ...base, VALIDATION_OPERATION: migrate, RELEASE_ACTION: "migrate" }));
  assert.throws(() => publication(deploy));
  assert.throws(() => publication({ ...recovery, GOOGLE_CLIENT_SECRET: "offline" }));
  assert.match(publication({ ...deploy, GOOGLE_CLIENT_SECRET: "offline" }).file, /validation-build/);
  assert.match(publication(recovery).file, /legacy-build/);
  assert.ok(!Object.hasOwn(publication(recovery).secrets, "GOOGLE_CLIENT_SECRET"));
});
test("dispatch sin autorización solo verifica; rechazo de inicialización, reintentos y permisos obsoletos", () => {
  assert.equal(select(env).action, "verify");
  for (const overrides of [{ INITIALIZE_D1: "true" }, { GITHUB_EVENT_NAME: "push" }, { GITHUB_SHA: "c".repeat(40) },
    { GITHUB_RUN_ATTEMPT: "2" }, { GITHUB_RUN_NUMBER: "54" }, { GITHUB_REF: "refs/heads/main" },
    { VALIDATION_OPERATION: `migrate:${ticket}` }, { VALIDATION_OPERATION: `recover:${ticket}` },
    { VALIDATION_OPERATION: `deploy:${ticket}:extra` }, { VALIDATION_OPERATION: "deploy" }]) {
    assert.throws(() => select({ ...env, VALIDATION_OPERATION: migrate, ...overrides }));
  }
  assert.equal(select({ ...env, VALIDATION_OPERATION: migrate }).action, "migrate");
  assert.equal(select({ ...env, VALIDATION_OPERATION: `deploy:${ticket}` }).action, "deploy");
  assert.equal(select({ ...env, VALIDATION_OPERATION: `recover:53:${env.GITHUB_SHA}:${crypto.randomUUID()}` }).action, "recover");
});

test("migración exclusiva desde baseline/auth; publicación y recuperación exigen 0003", () => {
  const prior = ["0000_baseline.sql", "0001_auth.sql"];
  const expected = [...prior, "0003_google.sql"];
  assert.ok(checkHistory("migrate", prior, expected));
  assert.throws(() => checkHistory("migrate", expected, expected));
  for (const action of ["deploy", "recover", "verify-google"]) {
    assert.throws(() => checkHistory(action, prior, expected));
    assert.equal(checkHistory(action, expected, expected), false);
  }
  for (const history of [[], prior.slice(1), [...prior, "0002_media.sql"], expected.toReversed()]) {
    assert.throws(() => checkHistory("verify", history, expected));
  }
});
