import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { operator } from "./fixtures.mjs";

// Sin persistencia ni salida de red. workers.dev es solo el Host de dispatchFetch.
const base = resolve(".wrangler/staging-build");
const read = path => readFileSync(`${base}/${path}`, "utf8");
const root = `${base}/dist/server`;
const config = JSON.parse(read("dist/server/wrangler.json"));
const origin = `https://${config.name}.offline.workers.dev`;
const random = () => randomBytes(32).toString("hex");
const gate = random();
const mf = new Miniflare(convertV4MiniflareOptions({
  compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
  modulesRoot: root,
  modules: [config.main, ...readdirSync(root, { recursive: true }).filter(n => n.endsWith(".mjs") && n !== config.main)]
    .map(path => ({ type: "ESModule", path: resolve(root, path) })),
  d1Databases: ["DB"], r2Buckets: ["MEDIA_PRIVATE", "MEDIA_PUBLIC"],
  bindings: { STAGING_ORIGIN: origin, STAGING_AUTH_SECRET: random(), STAGING_GATE: gate },
  outboundService: () => { throw new Error("Red deshabilitada"); },
}));
try {
  const db = await mf.getD1Database("DB");
  async function apply(sql) {
    const statements = sql.replaceAll("--> statement-breakpoint", "").split(";").filter(s => s.trim());
    await db.batch(statements.map(s => db.prepare(s)));
  }
  for (const name of readdirSync(`${base}/migrations`).sort()) await apply(read(`migrations/${name}`));
  assert.equal(await db.prepare("SELECT count(*) FROM user").first("count(*)"), 0);
  const email = `${random().slice(0, 12)}@example.org`;
  const password = random();
  await apply(await operator(email, password));
  await apply(read("fixtures.sql"));
  const objects = JSON.parse(read("objects.json"));
  const get = (path, init) => mf.dispatchFetch(origin + path, init);
  for (const item of objects) {
    const data = readFileSync(`../../tests/fixtures/baseline/${item.name}`);
    for (const [binding, key] of [["MEDIA_PRIVATE", item.draft], ["MEDIA_PUBLIC", item.key]]) {
      await (await mf.getR2Bucket(binding)).put(key, data, { sha256: item.sha });
    }
    assert.equal((await get(`/media/${item.draft}`)).status, 404);
    const path = `/media/${item.key}`;
    const head = await get(path, { method: "HEAD" });
    assert.equal(head.headers.get("content-type"), item.mime);
    assert.equal(Number(head.headers.get("content-length")), data.length);
    const partial = await get(path, { headers: { Range: "bytes=0-15" } });
    assert.equal(partial.status, 206);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), data.subarray(0, 16));
    assert.deepEqual(Buffer.from(await (await get(path)).arrayBuffer()), data);
  }
  for (const slug of ["lit", "plain"]) {
    const res = await get(`/preview/ar-${slug}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("x-robots-tag"), /noindex/);
    assert.equal(res.headers.get("x-poc-worker"), null);
    assert.ok((await res.text()).includes(objects.find(item => item.name === `${slug}.glb`).key));
  }
  for (const path of ["/", "/ssr", "/files", "/protected", "/login", "/api/health", "/api/media",
    "/api/access/admin", "/preview/error", "/preview/ar-lit?draft=1", "/api/auth/session"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await mf.dispatchFetch("https://wrong.invalid/preview/ar-lit")).status, 404);
  const headers = { origin, "content-type": "application/json", "X-Staging-Secret": gate };
  const post = (action, h = headers) => get(`/api/auth/${action}`, {
    method: "POST", headers: h, body: JSON.stringify({ email, password }),
  });
  for (const action of ["sign-up/email", "reset-password", "request-password-reset"]) {
    assert.equal((await post(action)).status, 404);
  }
  assert.equal((await post("sign-in/email", { ...headers, "X-Staging-Secret": random() })).status, 404);
  assert.equal((await post("sign-in/email", { ...headers, origin: "https://wrong.invalid" })).status, 404);
  const login = await post("sign-in/email");
  assert.equal(login.status, 200);
  assert.equal(await login.text(), "");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const session = () => get("/api/auth/session", { headers: { ...headers, cookie } });
  assert.equal((await session()).status, 204);
  assert.equal((await post("sign-out", { ...headers, cookie })).status, 200);
  assert.equal((await session()).status, 401);
  console.log("OK · staging aislado, migraciones, SSR, multimedia, denegaciones y sesión efímera");
} finally {
  await mf.dispose();
}
