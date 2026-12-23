import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { operator } from "../staging/fixtures.mjs";
import { exercise } from "./auth.mjs";

const root = resolve(".wrangler/validation-build");
const server = `${root}/dist/server`;
const config = JSON.parse(readFileSync(`${server}/wrangler.json`, "utf8"));
const origin = "https://luminarte-projects.offline.workers.dev";
const random = () => randomBytes(32).toString("hex");
const gate = random();
const mf = new Miniflare(convertV4MiniflareOptions({
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  modulesRoot: server,
  modules: [config.main, ...readdirSync(server, { recursive: true }).filter(p => p.endsWith(".mjs") && p !== config.main)]
    .map(path => ({ type: "ESModule", path: resolve(server, path) })),
  d1Databases: ["DB"], bindings: { VALIDATION_ORIGIN: origin, VALIDATION_AUTH_SECRET: random(), VALIDATION_GATE: gate },
  outboundService: () => { throw new Error("Red deshabilitada"); },
}));
try {
  const db = await mf.getD1Database("DB");
  async function apply(contents) {
    const sql = contents.replaceAll("--> statement-breakpoint", "");
    await db.batch(sql.split(";").filter(s => s.trim()).map(s => db.prepare(s)));
  }
  for (const name of ["0000_baseline.sql", "0001_auth.sql"]) await apply(readFileSync(`${root}/migrations/${name}`, "utf8"));
  await apply(readFileSync("validation/examples.sql", "utf8"));
  const email = `${random().slice(0, 12)}@example.org`;
  const password = random();
  const headers = { origin, "content-type": "application/json", "X-Validation-Secret": gate };
  const post = (action, overrides) => mf.dispatchFetch(`${origin}/api/auth/${action}`, {
    method: "POST", headers: { ...headers, ...overrides }, body: JSON.stringify({ email, password }),
  });
  assert.equal((await post("sign-in/email")).status, 404);
  await apply(await operator(email, password));
  for (const action of ["sign-up/email", "request-password-reset", "reset-password", "verify-password"]) {
    assert.equal((await post(action)).status, 404);
  }
  assert.equal((await post("sign-in/email", { origin: "https://wrong.invalid" })).status, 404);
  assert.equal((await post("sign-in/email", { "X-Validation-Secret": random() })).status, 404);
  await exercise(mf.dispatchFetch.bind(mf), origin, { email, password, gate });
  await apply(await operator(`${random()}@example.org`, random()));
  assert.equal((await post("sign-in/email")).status, 404);
  const get = path => mf.dispatchFetch(origin + path);
  for (const path of ["/", "/ssr", "/login", "/files", "/protected", "/preview/error", "/api/auth/session",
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
} finally {
  await mf.dispose();
}
