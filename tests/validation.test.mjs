import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { validationDatabaseId } from "../experiments/cloudflare-poc/validation/preflight.mjs";
import { mediaOrigin, signPut } from "../src/lib/storage/sign.ts";
import { application, checkWorker, cors, corsFor, origin, production, runtimeSecrets, validationConfig, worker } from "../validation/config.mjs";
import { baseline, intent, preflight } from "../validation/release.mjs";
import { prepare } from "../validation/prepare.mjs";
import { recoveryPoint } from "../validation/time-travel.mjs";

const build = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
const sha = "b".repeat(40);
const env = {
  GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "isravazquez/luminarte-projects",
  GITHUB_REF: "refs/heads/refactor/cloudflare", GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_RUN_NUMBER: "42", GITHUB_RUN_ATTEMPT: "1", GITHUB_SHA: sha, FULL_CI_SHA: sha,
  ACTIVE_VERSION: baseline, RELEASE_ENVIRONMENT: "cloudflare-validation", INITIALIZE_D1: "false",
  WORKERS_SUBDOMAIN: "luminarte", CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  D1_DATABASE_ID: validationDatabaseId,
  GOOGLE_CLIENT_ID: "offline.apps.googleusercontent.com", MEDIA_BUCKET_NAME: "luminarte-projects-media",
};
const inventory = {
  account: env.CLOUDFLARE_ACCOUNT_ID, worker,
  databases: [{ name: "luminarte-projects-db", uuid: validationDatabaseId },
    { name: "other", uuid: crypto.randomUUID() }],
  bucket: { name: env.MEDIA_BUCKET_NAME, public: false, storageClass: "Standard", cors: [cors] },
};

test("paquete Astro aislado: Wrangler local, recursos explícitos, sin secretos ni simuladores", () => {
  const secrets = Object.fromEntries(["VALIDATION_AUTH_SECRET", "GOOGLE_CLIENT_SECRET",
    "MEDIA_ACCESS_ID", "MEDIA_ACCESS_SECRET"].map(key => [key, crypto.randomUUID()]));
  const bindings = runtimeSecrets(secrets);
  assert.equal(bindings.BETTER_AUTH_SECRET, secrets.VALIDATION_AUTH_SECRET);
  assert.throws(() => runtimeSecrets({ ...secrets, VALIDATION_AUTH_SECRET: "short" }));
  for (const key of Object.keys(secrets)) assert.throws(() => runtimeSecrets({ ...secrets, [key]: "" }));
  const config = validationConfig(build, { ...env, ...secrets }, inventory);
  assert.equal(config.vars.AUTH_ORIGIN, "https://luminarte-projects.luminarte.workers.dev");
  assert.equal(config.workers_dev, true);
  assert.equal(config.keep_vars, true);
  assert.equal(config.d1_databases[0].database_id, validationDatabaseId);
  assert.equal(config.d1_databases[0].database_name, application);
  assert.deepEqual(config.r2_buckets, [{ binding: "MEDIA_BUCKET", bucket_name: env.MEDIA_BUCKET_NAME }]);
  assert.deepEqual(cors, { allowed: { origins: [origin], methods: ["PUT"],
    headers: ["Content-Type", "If-None-Match"] }, exposeHeaders: ["ETag"], maxAgeSeconds: 600 });
  mkdirSync(".wrangler", { recursive: true });
  const root = mkdtempSync(resolve(".wrangler/validation-"));
  try {
    cpSync("dist", `${root}/dist`, { recursive: true });
    const previous = { ...inventory, versions: [{ id: baseline, percentage: 100 }],
      bindings: [{ type: "d1", name: "DB", id: validationDatabaseId },
        { type: "r2_bucket", name: "MEDIA_BUCKET", bucket_name: env.MEDIA_BUCKET_NAME }] };
    const target = { ...env, ...secrets };
    delete target.MEDIA_BUCKET_NAME;
    const stage = objects => prepare(`${root}/dist`, target,
      { ...previous, bucket: { ...inventory.bucket, objects } });
    assert.throws(() => prepare(`${root}/dist`, target, { ...previous, bindings: previous.bindings.slice(0, 1) }));
    const file = stage(1);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), config);
    execFileSync(resolve("node_modules/.bin/wrangler"), ["deploy", "--dry-run", "--config",
      file, "--outdir", "package"], { cwd: root, stdio: "pipe",
      env: { PATH: process.env.PATH, HOME: root, CI: "1", WRANGLER_SEND_METRICS: "false" } });
    for (const dir of ["dist", "package"]) {
      for (const entry of readdirSync(`${root}/${dir}`, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const file = resolve(entry.parentPath, entry.name);
        const bytes = readFileSync(file);
        assert.ok(!/\.env|\.dev\.vars|\.pem$|\.sql$/.test(entry.name));
        assert.ok(!Object.values(secrets).some(value => bytes.includes(value)));
        if (!/\.(?:m?js|json|html)$/.test(file)) continue;
        const text = bytes.toString();
        assert.ok(!/mock_mail|127\.0\.0\.1:4319|projects\.invalid|synthetic\.admin|local-put|\/api\/health|X-Poc-Worker|BEGIN PRIVATE KEY/.test(text));
        if (file.includes("/dist/client/")) assert.ok(!/MEDIA_ACCESS_SECRET|BETTER_AUTH_SECRET|GOOGLE_CLIENT_SECRET/.test(text));
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("dominio definitivo: conservar solo el origen activo y su CORS", () => {
  const target = { ...inventory, origin: production };
  assert.throws(() => validationConfig(build, env, target));
  assert.throws(() => corsFor(`${production}.invalid`));
  const rule = corsFor(production);
  assert.deepEqual(rule.allowed.origins, ["https://projects.luminarte.mx"]);
  const config = validationConfig(build, env, { ...target, bucket: { ...target.bucket, cors: [rule] } });
  assert.equal(config.vars.AUTH_ORIGIN, production);
  assert.equal(config.workers_dev, false);
  assert.equal(config.routes, undefined);
});

test("D1 y R2: excluir terceros, destinos ambiguos y políticas abiertas", () => {
  for (const id of [undefined, inventory.databases[1].uuid, build.d1_databases[0].database_id]) {
    assert.throws(() => validationConfig(build, { ...env, D1_DATABASE_ID: id }, inventory));
  }
  for (const mismatch of [{ databases: [...inventory.databases, inventory.databases[0]] },
    { databases: [{ name: application, uuid: crypto.randomUUID() }] },
    { databases: [{ name: "other", uuid: validationDatabaseId }] },
    { account: "c".repeat(32) }, { worker: "other" }]) {
    assert.throws(() => validationConfig(build, env, { ...inventory, ...mismatch }));
  }
  for (const change of [{ public: true }, { name: "other" }, { storageClass: "InfrequentAccess" },
    { cors: [{ ...cors, allowed: { ...cors.allowed, origins: ["*"] } }] }]) {
    assert.throws(() => validationConfig(build, env, { ...inventory, bucket: { ...inventory.bucket, ...change } }));
  }
  const vars = validationConfig(build, env, inventory).vars;
  const endpoint = mediaOrigin(vars);
  assert.ok(endpoint && endpoint === vars.MEDIA_S3_ENDPOINT);
  for (const value of [undefined, endpoint.replace("https:", "http:"), endpoint.replace("//", "//user@"),
    `${endpoint}?x`, `${endpoint}/`, endpoint.replace("a".repeat(32), "b".repeat(32))]) {
    assert.equal(mediaOrigin({ ...vars, MEDIA_S3_ENDPOINT: value }), "");
  }
  assert.equal(mediaOrigin({ ...vars, MEDIA_BUCKET_NAME: "other" }), "");
  assert.throws(() => signPut({ endpoint, bucket: "other", access: "test", secret: "test" },
    `pending/${crypto.randomUUID()}`, "image/png", 1, Math.floor(Date.now() / 1000) + 60), /configuration/);
});

test("Time Travel: instante fijo, diagnóstico seguro y bloqueo ante cambios", async () => {
  const utc = Math.floor(Date.now() / 1000);
  const read = async () => [{ ok: 1, state: "[1]", utc }];
  const bookmark = "00000001-00000002-00000003-" + "a".repeat(32);
  const lookup = async timestamp => ({ bookmark: timestamp === new Date(utc * 1000).toISOString()
    ? bookmark : bookmark.replace("01-", "02-") });
  const point = await recoveryPoint(read, lookup);
  assert.equal(point.timestamp, new Date(utc * 1000).toISOString());
  assert.ok(!JSON.stringify(point).includes(bookmark));
  await assert.rejects(recoveryPoint(read, async () => ({})), /no devolvió/);
  await assert.rejects(recoveryPoint(read, async () => ({ bookmark: "invalid" })), /Formato/);
  await assert.rejects(recoveryPoint(read, async () => { throw new Error("confidencial"); }),
    { message: "No se pudo consultar Time Travel" });
  let n = 0;
  await assert.rejects(recoveryPoint(read, async () => ({ bookmark: bookmark.replace("01-", `0${++n}-`) })),
    /inestable/);
  await assert.rejects(recoveryPoint(async () => [{ ok: 1, state: `[${++n}]`, utc }], lookup), /concurrentes/);
  await assert.rejects(recoveryPoint(async () => [{ ok: 0 }], lookup), /Inventario/);
});

test("dispatch: CI completa del mismo SHA, ejecución única y cierre de todas las acciones remotas", () => {
  preflight(env);
  for (const mismatch of [{ GITHUB_REF: "refs/heads/main" }, { GITHUB_REPOSITORY: "fork/project" },
    { GITHUB_EVENT_NAME: "push" }, { RELEASE_ENVIRONMENT: "Production" }, { INITIALIZE_D1: "true" },
    { FULL_CI_SHA: "" }, { FULL_CI_SHA: "c".repeat(40) }, { VALIDATION_OPERATION: "deploy" }]) {
    assert.throws(() => preflight({ ...env, ...mismatch }));
  }
  for (const action of ["transfer-identity", "migrate-app", "recover-worker"]) {
    const version = action === "recover-worker" ? crypto.randomUUID() : baseline;
    assert.throws(() => intent({ ...env, ACTIVE_VERSION: version,
      VALIDATION_OPERATION: `${action}:42:${sha}:${version}` }));
  }
  const request = { ...env, GITHUB_ACTOR: "isravazquez", GITHUB_TRIGGERING_ACTOR: "isravazquez",
    CONFIRM_INTEGRATION: `deploy:${sha}:${"a".repeat(64)}` };
  assert.equal(intent(request), "deploy");
  assert.throws(() => preflight(request));
  for (const change of [{ GITHUB_ACTOR: "other" }, { GITHUB_TRIGGERING_ACTOR: "other" },
    { GITHUB_RUN_ATTEMPT: "2" }, { CONFIRM_INTEGRATION: `integrate:${sha}:${crypto.randomUUID()}` },
    { CONFIRM_INTEGRATION: `deploy:${"c".repeat(40)}:${"a".repeat(64)}` }]) {
    assert.throws(() => intent({ ...request, ...change }));
  }
});

test("recuperación: cada versión debe volver con su D1 y sus bindings compatibles", () => {
  const previous = { ...inventory, versions: [{ id: baseline, percentage: 100 }],
    bindings: [{ type: "d1", name: "DB", id: validationDatabaseId }] };
  const next = crypto.randomUUID();
  const integrated = { ...inventory, versions: [{ id: next, percentage: 100 }], bindings: [
    { type: "d1", name: "DB", id: validationDatabaseId },
    { type: "r2_bucket", name: "MEDIA_BUCKET", bucket_name: env.MEDIA_BUCKET_NAME },
  ] };
  checkWorker(previous, env, baseline, true);
  checkWorker(integrated, env, next, false);
  assert.throws(() => checkWorker({ ...previous, bindings: integrated.bindings }, env, baseline, true));
  assert.throws(() => checkWorker({ ...integrated, versions: [...integrated.versions, ...previous.versions] }, env, next, false));
  assert.throws(() => checkWorker({ ...integrated, bindings: [...integrated.bindings, ...previous.bindings] }, env, next, false));
});
