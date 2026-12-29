import assert from "node:assert/strict";
import { validationDatabaseId } from "../experiments/cloudflare-poc/validation/preflight.mjs";
import { mediaBucket } from "../src/lib/storage/sign.ts";

export const worker = "luminarte-projects";
export const origin = `https://${worker}.luminarte.workers.dev`;
export const application = "luminarte-projects-app-db";
export const cors = {
  AllowedOrigins: [origin], AllowedMethods: ["PUT"],
  AllowedHeaders: ["Content-Type", "If-None-Match"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 600,
};

// Sólo en memoria al preparar el runtime; nunca incluirlos en el paquete de Astro.
export function runtimeSecrets(env) {
  const mapped = {
    AUTH_GATE: env.VALIDATION_GATE, BETTER_AUTH_SECRET: env.VALIDATION_AUTH_SECRET,
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
    MEDIA_ACCESS_ID: env.MEDIA_ACCESS_ID, MEDIA_ACCESS_SECRET: env.MEDIA_ACCESS_SECRET,
  };
  assert.ok(Object.values(mapped).every(value => typeof value === "string" && value.trim()));
  assert.ok(mapped.AUTH_GATE !== mapped.BETTER_AUTH_SECRET);
  return mapped;
}

// El inventario debe ser independiente de las variables de destino. En 7H.3 sólo es sintético.
export function checkTargets(env, inventory) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  const id = env.APP_D1_DATABASE_ID;
  assert.ok(/^[a-f0-9]{32}$/.test(account) && inventory.account === account);
  assert.ok(env.D1_DATABASE_ID === validationDatabaseId && id !== validationDatabaseId &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) &&
    !id.startsWith("00000000-0000-4000-8000-"));
  for (const [name, uuid] of [["luminarte-projects-db", validationDatabaseId], [application, id]]) {
    const matches = inventory.databases.filter(db => db.name === name || db.uuid === uuid);
    assert.ok(matches.length === 1 && matches[0].name === name && matches[0].uuid === uuid);
  }
  assert.ok(inventory.worker === worker && env.WORKERS_SUBDOMAIN === "luminarte");
}

export function checkWorker(inventory, env, version, experimental) {
  checkTargets(env, inventory);
  const { versions, bindings } = inventory;
  assert.ok(versions.length === 1 && versions[0].percentage === 100 && versions[0].id === version);
  const db = bindings.filter(item => item.type === "d1");
  const r2 = bindings.filter(item => item.type === "r2_bucket");
  assert.ok(db.length === 1 && db[0].name === "DB" &&
    db[0].id === (experimental ? validationDatabaseId : env.APP_D1_DATABASE_ID));
  assert.ok(experimental ? !r2.length :
    r2.length === 1 && r2[0].name === "MEDIA_BUCKET" && r2[0].bucket_name === mediaBucket);
}

export function validationConfig(build, env, inventory) {
  checkTargets(env, inventory);
  assert.ok(env.MEDIA_BUCKET_NAME === mediaBucket && inventory.bucket.name === mediaBucket &&
    inventory.bucket.public === false && inventory.bucket.storageClass === "Standard");
  assert.deepEqual(inventory.bucket.cors, [cors]);
  assert.ok(/^[\w-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID));
  assert.equal(build.name, "luminarte-projects-local");
  assert.equal(build.main, "entry.mjs");
  assert.equal(build.no_bundle, true);
  assert.deepEqual(build.rules, [{ type: "ESModule", globs: ["**/*.js", "**/*.mjs"] }]);
  assert.equal(build.compatibility_date, "2026-12-10");
  assert.deepEqual(build.compatibility_flags, ["nodejs_compat"]);
  assert.deepEqual(build.assets, { binding: "ASSETS", directory: "../client", run_worker_first: false });
  assert.deepEqual(build.triggers, {});
  assert.equal(build.observability.redact_query_string, true);
  assert.deepEqual(build.d1_databases.map(db => db.binding), ["DB"]);
  assert.deepEqual(build.r2_buckets.map(bucket => bucket.binding), ["MEDIA_BUCKET"]);
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  // Lista positiva: no heredar vars, rutas, servicios ni recursos locales del adaptador.
  return {
    name: worker, account_id: account, main: build.main, no_bundle: true, rules: build.rules,
    compatibility_date: build.compatibility_date, compatibility_flags: build.compatibility_flags,
    assets: build.assets, workers_dev: true, preview_urls: false,
    observability: { enabled: false, redact_query_string: true },
    d1_databases: [{ binding: "DB", database_name: application, database_id: env.APP_D1_DATABASE_ID,
      migrations_dir: "../../migrations" }],
    r2_buckets: [{ binding: "MEDIA_BUCKET", bucket_name: mediaBucket }],
    vars: {
      AUTH_ORIGIN: origin, GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
      MEDIA_ACCOUNT_ID: account, MEDIA_S3_ENDPOINT: `https://${account}.r2.cloudflarestorage.com`,
      MEDIA_BUCKET_NAME: mediaBucket,
    },
  };
}
