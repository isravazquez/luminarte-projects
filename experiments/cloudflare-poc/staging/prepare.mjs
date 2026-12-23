import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fixtures } from "./fixtures.mjs";

const root = resolve(".wrangler/staging-build");
const read = file => readFileSync(file, "utf8");
const config = JSON.parse(read("staging/wrangler.json"));
const [subdomain, database, ...extra] = process.argv.slice(2);
if (subdomain || database) {
  assert.match(subdomain, /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/);
  assert.match(database, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.notEqual(database, JSON.parse(read("wrangler.jsonc")).d1_databases[0].database_id);
  config.vars.STAGING_ORIGIN = `https://${config.name}.${subdomain}.workers.dev`;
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
json("cors.json", { rules: [{ allowed: { origins: [config.vars.STAGING_ORIGIN],
  methods: ["PUT"], headers: ["Content-Type"] }, exposeHeaders: ["ETag"], maxAgeSeconds: 60 }] });
const { objects, sql } = fixtures();
json("objects.json", objects);
write("fixtures.sql", sql);
for (const path of [
  "astro.config.mjs", "tsconfig.json", "src/Proposal.astro", "src/analytics.d.ts", "src/preview.css",
  "src/reference", "src/auth/options.ts", "src/db/auth-schema.ts", "src/db/media-schema.ts", "src/db/public.ts",
  "src/media/serve.ts", "src/pages/media/[key].ts",
  "public/logo.png", "public/logo.avif", "public/favicon.ico", "public/favicon.png",
  ...["three.module", "three.core", "model-viewer-module", "model-viewer-effects"].map(n => `public/vendor/${n}.min.js`),
  "migrations/0000_baseline.sql", "migrations/0002_media.sql",
]) cpSync(path, `${root}/${path}`, { recursive: true });
write("src/worker.ts", read("staging/worker.ts"));
write("src/db/schema.ts", read("src/db/schema.ts").replace(/\/\/ Buzón[^]*?(?=const dates =)/, ""));
write("src/pages/preview/[slug].astro", read("staging/preview.astro"));
write("migrations/0001_auth.sql", read("migrations/0001_auth.sql")
  .replace(/--> statement-breakpoint\s*CREATE TABLE `mock_mail`[^;]+;/, ""));
assert(!read(`${root}/migrations/0001_auth.sql`).includes("mock_mail"));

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
assert.equal(built.vars.STAGING_ORIGIN, config.vars.STAGING_ORIGIN);
assert.equal(built.preview_urls, false);
assert.equal(built.workers_dev, true);
assert.equal(built.d1_databases[0].database_id, config.d1_databases[0].database_id);
assert.deepEqual(built.secrets.required, config.secrets.required);
assert.equal(built.no_bundle, true);
const files = directory => readdirSync(`${root}/${directory}`, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => resolve(entry.parentPath, entry.name));
const assets = files("dist/client").filter(path => !/\/(_headers|\.assetsignore)$/.test(path));
for (const path of files("dist/server")) if (path.endsWith(".map")) rmSync(path);
const modules = files("dist/server").filter(path => !path.endsWith("/wrangler.json"));
for (const path of modules) {
  assert.match(path, /\.m?js$/);
  writeFileSync(path, read(path).replace(/^\/\/# sourceMappingURL=.*$/gm, ""));
  assert.doesNotMatch(read(path), /mock_mail|synthetic-owner|test-users\.json|Fallo simulado|X-Poc-Worker|\/api\/health|\/api\/access\/|127\.0\.0\.1:8788/i);
}
for (const path of assets) assert.match(path, /\.(css|woff2?|js|ico|png|avif)$/);
const bytes = modules.reduce((total, path) => total + statSync(path).size, 0);
const largest = Math.max(...assets.map(path => statSync(path).size));
assert(bytes <= 64 * 1024 ** 2 && largest <= 25 * 1024 ** 2 && assets.length <= 20000);
console.log({ modules: modules.length, bytes, assets: assets.length, largest });
run("wrangler", "deploy", "--dry-run", "--config", file, "--outdir", "dry-run");
