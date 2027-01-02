import assert from "node:assert/strict";
import corsPolicy from "./cors.json" with { type: "json" };
import { mediaBucket } from "../src/lib/storage/sign.ts";

export const validationDatabaseId = "bdefdd6b-bce5-4d08-b49c-b429d783aec0";
export const worker = "luminarte-projects";
export const origin = `https://${worker}.luminarte.workers.dev`;
export const production = "https://projects.luminarte.mx";
export const application = "luminarte-projects-db";
export const cors = corsPolicy.rules[0];
assert.equal(corsPolicy.rules.length, 1);

export function corsFor(site) {
  assert.ok(site === origin || site === production, "Origen no autorizado");
  return { ...cors, allowed: { ...cors.allowed, origins: [site] } };
}

// Sólo en memoria al preparar el runtime; nunca incluirlos en el paquete de Astro.
export function runtimeSecrets(env) {
  const mapped = {
    BETTER_AUTH_SECRET: env.VALIDATION_AUTH_SECRET,
    GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET,
    MEDIA_ACCESS_ID: env.MEDIA_ACCESS_ID, MEDIA_ACCESS_SECRET: env.MEDIA_ACCESS_SECRET,
  };
  assert.ok(Object.values(mapped).every(value => typeof value === "string" && value.trim()));
  assert.ok(mapped.BETTER_AUTH_SECRET.length >= 32);
  return mapped;
}

// El inventario debe ser independiente de las variables de destino.
export function checkTargets(env, inventory) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  assert.ok(/^[a-f0-9]{32}$/.test(account) && inventory.account === account);
  assert.equal(env.D1_DATABASE_ID, validationDatabaseId);
  const matches = inventory.databases.filter(db => db.name === application || db.uuid === validationDatabaseId);
  assert.ok(matches.length === 1 && matches[0].name === application && matches[0].uuid === validationDatabaseId);
  assert.ok(inventory.worker === worker && env.WORKERS_SUBDOMAIN === "luminarte");
}

export function checkWorker(inventory, env, version, experimental) {
  checkTargets(env, inventory);
  const { versions, bindings } = inventory;
  assert.ok(versions.length === 1 && versions[0].percentage === 100 && versions[0].id === version);
  const db = bindings.filter(item => item.type === "d1");
  const r2 = bindings.filter(item => item.type === "r2_bucket");
  assert.ok(db.length === 1 && db[0].name === "DB" && db[0].id === validationDatabaseId);
  assert.ok(experimental ? !r2.length :
    r2.length === 1 && r2[0].name === "MEDIA_BUCKET" && r2[0].bucket_name === mediaBucket);
}

export function validationConfig(build, env, inventory) {
  checkTargets(env, inventory);
  assert.ok(env.MEDIA_BUCKET_NAME === mediaBucket && inventory.bucket.name === mediaBucket &&
    inventory.bucket.public === false && inventory.bucket.storageClass === "Standard");
  const site = inventory.origin ?? origin;
  assert.deepEqual(inventory.bucket.cors, [corsFor(site)]);
  assert.ok(/^[\w-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID));
  assert.equal(build.name, worker);
  assert.equal(build.main, "entry.mjs");
  assert.equal(build.no_bundle, true);
  assert.deepEqual(build.rules, [{ type: "ESModule", globs: ["**/*.js", "**/*.mjs"] }]);
  assert.equal(build.compatibility_date, "2026-12-10");
  assert.deepEqual(build.compatibility_flags, ["nodejs_compat"]);
  assert.deepEqual(build.assets, { binding: "ASSETS", directory: "../client", run_worker_first: false });
  assert.deepEqual(build.triggers, { crons: ["0 9 * * *"] });
  assert.equal(build.observability.redact_query_string, true);
  assert.deepEqual(build.d1_databases.map(db => db.binding), ["DB"]);
  assert.deepEqual(build.r2_buckets.map(bucket => bucket.binding), ["MEDIA_BUCKET"]);
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  // Lista positiva: no heredar vars, rutas, servicios ni recursos locales del adaptador.
  return {
    name: worker, account_id: account, main: build.main, no_bundle: true, rules: build.rules,
    compatibility_date: build.compatibility_date, compatibility_flags: build.compatibility_flags,
    assets: build.assets, workers_dev: site === origin, preview_urls: false, keep_vars: true,
    triggers: { crons: ["0 9 * * *"] },
    observability: { enabled: false, redact_query_string: true },
    d1_databases: [{ binding: "DB", database_name: application, database_id: validationDatabaseId,
      migrations_dir: "../../migrations" }],
    r2_buckets: [{ binding: "MEDIA_BUCKET", bucket_name: mediaBucket }],
    vars: {
      AUTH_ORIGIN: site, GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID,
      MEDIA_ACCOUNT_ID: account, MEDIA_S3_ENDPOINT: `https://${account}.r2.cloudflarestorage.com`,
      MEDIA_BUCKET_NAME: mediaBucket,
    },
  };
}
