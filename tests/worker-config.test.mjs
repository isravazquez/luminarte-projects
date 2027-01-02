import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { application, validationDatabaseId, worker } from "../validation/config.mjs";
import { mediaBucket } from "../src/lib/storage/sign.ts";

// Comprueba el artefacto que se publicará, no solo la entrada del adaptador.
test("Astro conserva el Worker, sus recursos y el cron, sin redefinir variables del dashboard", () => {
  const config = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
  assert.equal(config.name, worker);
  assert.equal(config.main, "entry.mjs");
  assert.equal(config.no_bundle, true);
  assert.equal(config.keep_vars, true);
  assert.deepEqual(Object.keys(config.vars ?? {}), []);
  assert.equal(config.workers_dev, true);
  assert.equal(config.preview_urls, false);
  assert.equal(config.route, undefined);
  assert.deepEqual(config.routes ?? [], []);
  assert.deepEqual(config.triggers.crons, ["0 9 * * *"]);
  assert.deepEqual(config.assets, { binding: "ASSETS", directory: "../client", run_worker_first: false });
  assert.deepEqual(config.d1_databases.map(db => [db.binding, db.database_name, db.database_id, db.remote]),
    [["DB", application, validationDatabaseId, false]]);
  assert.deepEqual(config.r2_buckets.map(bucket => [bucket.binding, bucket.bucket_name, bucket.remote]),
    [["MEDIA_BUCKET", mediaBucket, false]]);
});
