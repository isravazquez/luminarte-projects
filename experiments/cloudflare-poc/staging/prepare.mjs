import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fixtures } from "./fixtures.mjs";

const legacy = process.argv[2] === "--legacy";
const d1Only = legacy || process.argv[2] === "--d1-only";
const review = process.env.LOCAL_REVIEW === "1";
const root = resolve(legacy ? ".wrangler/legacy-build" : review ? ".wrangler/review-build" :
  d1Only ? ".wrangler/validation-build" : ".wrangler/staging-build");
const read = file => readFileSync(file, "utf8");
const previous = "9ad382470a1fe357e1f05c2a5d04210bcec56e57";
if (legacy) {
  execFileSync("git", ["diff", "--quiet", previous, "--", "package-lock.json", "astro.config.mjs", "tsconfig.json",
    "src/Proposal.astro", "src/preview.css", "src/db/public.ts", "staging/preview.astro", "scripts/sync-viewer.mjs",
    "../../tests/fixtures/baseline"]);
}
const source = path => legacy ? execFileSync("git", ["show", `${previous}:experiments/cloudflare-poc/${path}`],
  { encoding: "utf8" }) : read(path);
const config = JSON.parse(source(d1Only ? "validation/wrangler.json" : "staging/wrangler.json"));
const [subdomain, database, ...extra] = process.argv.slice(d1Only ? 3 : 2);
if (subdomain || database) {
  if (d1Only && !legacy) {
    assert.equal(subdomain, "luminarte");
    assert.ok(/^[\w-]+\.apps\.googleusercontent\.com$/.test(process.env.GOOGLE_CLIENT_ID ?? ""), "Invalid client ID");
    config.vars.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
  }
  assert.match(subdomain, /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/);
  assert.match(database, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(database, JSON.parse(read("wrangler.jsonc")).d1_databases[0].database_id);
  config.vars[d1Only ? "VALIDATION_ORIGIN" : "STAGING_ORIGIN"] = `https://${config.name}.${subdomain}.workers.dev`;
  config.d1_databases[0].database_id = database;
}
assert.equal(extra.length, 0);
rmSync(root, { force: true, recursive: true });
function write(path, data) {
  mkdirSync(dirname(`${root}/${path}`), { recursive: true });
  writeFileSync(`${root}/${path}`, data);
}
function json(path, data) { write(path, JSON.stringify(data, null, 2)); }
json("wrangler.json", config);
json("package.json", { type: "module", private: true });
for (const path of [
  "astro.config.mjs", "tsconfig.json", "src/Proposal.astro", "src/analytics.d.ts", "src/preview.css",
  "src/reference", "src/db/public.ts",
  "public/logo.png", "public/logo.avif", "public/favicon.ico", "public/favicon.png",
  ...["three.module", "three.core", "model-viewer-module", "model-viewer-effects"].map(n => `public/vendor/${n}.min.js`),
  "migrations/0000_baseline.sql",
]) cpSync(path, `${root}/${path}`, { recursive: true });
for (const path of ["src/auth/options.ts", "src/db/auth-schema.ts"]) write(path, source(path));
write("src/db/schema.ts", source("src/db/schema.ts").replace(/\/\/ Buzón[^]*?(?=const dates =)/, ""));
write("src/pages/preview/[slug].astro", read("staging/preview.astro"));
write("migrations/0001_auth.sql", read("migrations/0001_auth.sql")
  .replace(/--> statement-breakpoint\s*CREATE TABLE `mock_mail`[^;]+;/, ""));
assert(!read(`${root}/migrations/0001_auth.sql`).includes("mock_mail"));
if (d1Only) {
  if (!legacy) write("migrations/0003_google.sql", read("migrations/0003_google.sql"));
  write("src/worker.ts", source("validation/worker.ts"));
  for (const name of ["lit.glb", "plain.glb", "test.mp4"]) {
    write(`public/examples/${name}`, readFileSync(`../../tests/fixtures/baseline/${name}`));
  }
} else {
  json("cors.json", { rules: [{ allowed: { origins: [config.vars.STAGING_ORIGIN],
    methods: ["PUT"], headers: ["Content-Type"] }, exposeHeaders: ["ETag"], maxAgeSeconds: 60 }] });
  const { objects, sql } = fixtures();
  json("objects.json", objects);
  write("fixtures.sql", sql);
  for (const path of ["src/db/media-schema.ts",
    "src/media/serve.ts", "src/pages/media/[key].ts", "migrations/0002_media.sql"]) {
    cpSync(path, `${root}/${path}`, { recursive: true });
  }
  write("src/worker.ts", read("staging/worker.ts"));
}

// No heredar tokens, variables públicas, .env ni el directorio de configuración del usuario.
const run = (cli, ...args) => execFileSync(resolve("node_modules/.bin", cli), args, {
  cwd: root, stdio: "inherit", env: { PATH: process.env.PATH, HOME: root,
    ASTRO_TELEMETRY_DISABLED: "1", WRANGLER_SEND_METRICS: "false", CI: "true" },
});
run("wrangler", "types");
run("astro", "check");
run("astro", "build");
const file = "dist/server/wrangler.json";
const built = JSON.parse(read(`${root}/${file}`));
assert.equal(built.name, config.name);
assert.deepEqual(built.vars, config.vars);
assert.equal(built.preview_urls, false);
assert.equal(built.workers_dev, true);
assert.equal(built.d1_databases[0].database_id, config.d1_databases[0].database_id);
assert.deepEqual(built.secrets?.required, config.secrets?.required);
if (d1Only) {
  assert.equal(built.name, "luminarte-projects");
  assert.equal(built.d1_databases.length, 1);
  assert.equal(built.d1_databases[0].database_name, "luminarte-projects-db");
  assert.equal(built.r2_buckets.length, 0);
  assert(!built.route && !built.routes?.length && !built.triggers?.crons?.length);
}
assert.equal(built.no_bundle, true);
const files = directory => readdirSync(`${root}/${directory}`, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name));
const assets = files("dist/client").filter(path => !/\/(_headers|\.assetsignore)$/.test(path));
for (const path of files("dist/server")) if (path.endsWith(".map")) rmSync(path);
const modules = files("dist/server").filter(path => !path.endsWith("/wrangler.json"));
for (const path of modules) {
  assert.match(path, /\.m?js$/);
  assert.ok(!/node_modules\/kysely\/|KyselyDialect|class Kysely|new Kysely\(/.test(read(path)), "Kysely en bundle");
  writeFileSync(path, read(path).replace(/^\/\/# sourceMappingURL=.*$/gm, ""));
  assert.doesNotMatch(read(path), /mock_mail|synthetic-owner|test-users\.json|Fallo simulado|X-Poc-Worker|\/api\/health|\/api\/access\/|127\.0\.0\.1:8788/i);
  if (d1Only) assert.doesNotMatch(read(path), /MEDIA_PRIVATE|MEDIA_PUBLIC|STAGING_GATE|\/api\/media|synthetic-employee/);
}
for (const path of assets) assert.match(path, /\.(css|woff2?|js|ico|png|avif)$|\/examples\/(lit\.glb|plain\.glb|test\.mp4)$/);
const bytes = modules.reduce((total, path) => total + statSync(path).size, 0);
const largest = Math.max(...assets.map(path => statSync(path).size));
assert(bytes <= 64 * 1024 ** 2 && largest <= 25 * 1024 ** 2 && assets.length <= 20000);
console.log({ modules: modules.length, bytes, assets: assets.length, largest });
if (!review) run("wrangler", "deploy", "--dry-run", "--config", file, "--outdir", "dry-run");
