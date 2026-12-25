import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { measure, report } from "./cpu.mjs";
import { exercise, provider } from "./auth.mjs";
import { verifyHttp } from "./http.mjs";

const legacy = process.argv.includes("--legacy");
const snapshot = legacy || process.argv.includes("--snapshot");
const variant = process.env.LOCAL_VARIANT;
if (variant) assert.ok(snapshot && !legacy && /^V[0-3]$/.test(variant));
const root = resolve(variant ? `.wrangler/experiment-${variant}` : legacy ? ".wrangler/legacy-build" :
  process.env.LOCAL_REVIEW === "1" ? ".wrangler/review-build" : ".wrangler/validation-build");
const server = `${root}/dist/server`;
const config = JSON.parse(readFileSync(`${server}/wrangler.json`, "utf8"));
assert.equal(config.observability.redact_query_string, true);
assert.deepEqual(config.secrets.required, ["VALIDATION_AUTH_SECRET", "VALIDATION_GATE", ...(legacy ? [] : ["GOOGLE_CLIENT_SECRET"])]);
const origin = "https://luminarte-projects.offline.workers.dev";
const random = () => randomBytes(32).toString("hex");
const gate = random();
const google = provider(origin);
const persistence = snapshot ? mkdtempSync(".wrangler/compat-") : undefined;
if (snapshot) cpSync(".wrangler/validation-build/test-db/v3", persistence, { recursive: true });
const queries = process.argv.includes("--queries");
// Módulo exclusivo de la prueba: contar prepare(), sin capturar SQL ni argumentos.
const probe = {
  type: "ESModule", path: resolve(server, "probe.mjs"),
  contents: `import worker from "./${config.main}";
    export default { async fetch(request, env, ctx) {
      let count = 0;
      const DB = new Proxy(env.DB, { get(target, name) {
        if (name === "prepare") return (...args) => { count++; return target.prepare(...args); };
        const value = target[name];
        return typeof value === "function" ? value.bind(target) : value;
      } });
      const response = await worker.fetch(request, { ...env, DB }, ctx);
      const result = new Response(response.body, response);
      result.headers.set("X-Prepared", String(count));
      return result;
    } }`,
};
const options = convertV4MiniflareOptions({
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  modulesRoot: server,
  modules: [...(queries ? [probe] : []), ...[config.main, ...readdirSync(server, { recursive: true })
    .filter(p => p.endsWith(".mjs") && p !== config.main)]
    .map(path => ({ type: "ESModule", path: resolve(server, path) }))],
  cf: false, resourcePersistencePath: persistence && resolve(persistence),
  d1Databases: { DB: "00000000-0000-4000-8000-000000000002" },
  bindings: { ...(!legacy && google.bindings), VALIDATION_ORIGIN: origin, VALIDATION_AUTH_SECRET: random(), VALIDATION_GATE: gate },
  outboundService: legacy ? () => Response.error() : google.respond,
});
const mf = new Miniflare(options);
try {
  await measure("arranque", () => mf.ready);
  const db = await mf.getD1Database("DB");
  async function apply(contents) {
    const sql = contents.replaceAll("--> statement-breakpoint", "");
    await db.batch(sql.split(";").filter(s => s.trim()).map(s => db.prepare(s)));
  }
  const migrations = ["0000_baseline.sql", "0001_auth.sql", "0003_google.sql"];
  if (!snapshot) {
    for (const name of migrations) await apply(readFileSync(`${root}/migrations/${name}`, "utf8"));
    await apply(readFileSync("validation/examples.sql", "utf8"));
  } else {
    assert.deepEqual((await db.prepare("SELECT name FROM d1_migrations ORDER BY id").all()).results.map(r => r.name), migrations);
  }
  const get = path => mf.dispatchFetch(origin + path);
  await measure("primer SSR", async () => assert.equal((await get("/preview/ar-lit")).status, 200));
  for (const path of ["/", "/ssr", "/files", "/protected", "/preview/error", "/api/auth/session",
    "/api/health", "/api/media", "/api/access/owner", "/preview/ar-lit?draft=1", "/media/a.glb"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await mf.dispatchFetch("https://projects.luminarte.mx/preview/ar-lit")).status, 404);
  for (const model of ["lit", "plain"]) {
    const res = await get(`/preview/ar-${model}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
    const html = await res.text();
    assert.ok(html.includes(`/examples/${model}.glb`));
    assert.equal(html.includes("/examples/test.mp4"), model === "lit");
    assert.doesNotMatch(html, /synthetic-owner|test-users|127\.0\.0\.1|STAGING_GATE/);
  }
  for (const name of ["lit.glb", "plain.glb", "test.mp4"]) {
    assert.deepEqual(readFileSync(`${root}/dist/client/examples/${name}`),
      readFileSync(`../../tests/fixtures/baseline/${name}`));
  }
  console.log("OK · SSR sin R2, noindex, rutas privadas excluidas y assets sintéticos íntegros");
  if (process.argv.includes("--bench") || queries) {
    for (let i = 0; i < (queries ? 1 : 25); i++) {
      const res = await measure("SSR", () => get("/preview/ar-lit"));
      assert.equal(res.status, 200);
      await res.arrayBuffer();
    }
  }
  await verifyHttp("offline", {
    profile: legacy ? "legacy" : "google",
    request(url) {
      const path = new URL(url).pathname;
      // Static Assets precede al Worker. Comprobar los bytes del build, sin salida de red.
      if (path.endsWith(".glb")) return new Response(readFileSync(`${root}/dist/client${path}`),
        { headers: { "content-type": "model/gltf-binary" } });
      return get(path);
    },
  });
  if (legacy) {
    const headers = { "X-Validation-Secret": gate, origin, "content-type": "application/json" };
    const closed = async () => {
      assert.equal((await mf.dispatchFetch(origin + "/protected", { headers })).status, 404);
      assert.equal((await mf.dispatchFetch(origin + "/api/auth/sign-in/email",
        { headers, method: "POST", body: "{}" })).status, 404);
      assert.equal(await db.prepare("SELECT count(*) n FROM session").first("n"), 0);
    };
    await closed();
    await db.prepare("INSERT INTO user(id,name,email,role,status) VALUES('test','Test','test@example.invalid','admin','pending')").run();
    await closed();
    await db.prepare("UPDATE user SET status='active', email_verified=1").run();
    await db.prepare("INSERT INTO account(id,user_id,provider_id,account_id,updated_at) VALUES('test','test','google','test',1)").run();
    await closed();
    assert.equal((await get("/preview/ar-lit")).status, 200);
    assert.equal((await get("/preview/ar-plain")).status, 200);
    console.log("OK · 9ad3824 con D1 0003: sin usuarios, admin pendiente y vinculado, acceso anterior cerrado");
  } else await exercise(mf, db, origin, gate, google, async () => {
    await mf.setOptions(options);
    return mf.getD1Database("DB");
  }, measure);
  report();
} finally {
  await mf.dispose();
  if (persistence) rmSync(persistence, { recursive: true, force: true });
}
