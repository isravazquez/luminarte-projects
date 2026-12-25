// Solo diagnóstico local sobre el build de revisión. Nunca guardar perfiles ni peticiones.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { provider } from "./auth.mjs";
import { measure, report } from "./cpu.mjs";

const mode = process.argv[2];
assert.ok(["--bench", "--v8", "--queries"].includes(mode) && process.argv.length === 3);
const restart = process.env.PROFILE_RESTART === "1";
const micro = mode === "--bench" && (!restart || process.env.PROFILE_INIT === "1");
const variant = process.env.LOCAL_VARIANT;
if (variant) assert.match(variant, /^V[0-3]$/);
const server = resolve(variant ? `.wrangler/experiment-${variant}/dist/server` : ".wrangler/review-build/dist/server");
const config = JSON.parse(readFileSync(`${server}/wrangler.json`, "utf8"));
const entry = readFileSync(`${server}/${config.main}`, "utf8");
const origin = "https://luminarte-projects.offline.workers.dev";
const google = provider(origin);
const random = () => randomBytes(32).toString("hex");
const gate = random();
const dbId = "00000000-0000-4000-8000-000000000002";
assert.equal(config.d1_databases[0].database_id, dbId);
const modules = [config.main, ...readdirSync(server, { recursive: true })
  .filter(p => p.endsWith(".mjs") && p !== config.main)]
  .map(path => ({ type: "ESModule", path: resolve(server, path) }));

// Micropruebas independientes, sin reemplazar el handler en los perfiles V8.
if (micro) {
  modules[0].contents = `${entry}\nexport { createAuth, router, getGooglePublicKeys };`;
  modules.unshift({ type: "ESModule", path: `${server}/probe.mjs`, contents: `
    import { createAuth, router, getGooglePublicKeys } from "./${config.main}";
    export default { async fetch(req, env) {
      const [, path, count] = new URL(req.url).pathname.split("/");
      for (let i = 0; i < Number(count); i++) {
        if (path === "empty") continue;
        if (path === "jwks") { await getGooglePublicKeys("test"); continue; }
        if (path === "d1") { await env.DB.prepare("SELECT 1").first(); continue; }
        const auth = createAuth(env.DB, env.VALIDATION_ORIGIN, env.VALIDATION_AUTH_SECRET,
          {clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET});
        const context = await auth.$context;
        if (path === "router") router(context, auth.options);
      }
      return new Response(null, {status:204});
    } };` });
}
if (mode === "--queries") {
  modules.unshift({ type: "ESModule", path: `${server}/probe.mjs`, contents: `
    import worker from "./${config.main}";
    export default { async fetch(req, env, ctx) {
      const ops = [];
      const DB = new Proxy(env.DB, {get(db, key) {
        if (key === "prepare") return sql => {
          const op = sql.trim().split(/\\s/)[0].toUpperCase();
          const table = sql.match(/(?:FROM|INTO|UPDATE)\\s+["\\x60]?(user|session|account|verification|rate_limit)\\b/i)?.[1];
          ops.push((["SELECT","INSERT","UPDATE","DELETE"].includes(op) ? op : "other") + ":" + (table ?? "?"));
          return db.prepare(sql);
        };
        return typeof db[key] === "function" ? db[key].bind(db) : db[key];
      }});
      const res = await worker.fetch(req, {...env, DB}, ctx);
      const out = new Response(res.body, res);
      out.headers.set("X-Ops", ops.join(" "));
      return out;
    } };` });
}

async function inspector(mf) {
  const url = await mf.getInspectorURL();
  assert.equal(url.hostname, "127.0.0.1");
  url.pathname = "/core:user:";
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    ws.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      if (message.error) reject(new Error(method));
      else resolve(message.result);
    };
    ws.send(JSON.stringify({ method: `Profiler.${method}`, params, id: ++id }));
  });
  await call("enable");
  await call("setSamplingInterval", { interval: 100 });
  return { call, close: () => ws.close() };
}

function summarize(label, { nodes }) {
  const parents = new Map();
  for (const node of nodes) for (const child of node.children ?? []) parents.set(child, node);
  const hits = new Map();
  for (const node of nodes) {
    if (!node.hitCount) continue;
    let group = "resto";
    for (let n = node; n; n = parents.get(n.id)) {
      const f = n.callFrame.functionName;
      if (["(idle)", "(program)", "(garbage collector)"].includes(f)) { group = f; break; }
      if (n.callFrame.url.includes("cloudflare-internal:d1")) { group = "D1"; break; }
      if (n.callFrame.url.endsWith("entry.mjs")) {
        const file = sources[n.callFrame.lineNumber] ?? "";
        group = file.includes("drizzle") ? "Drizzle" : file.includes("better-auth") ?
          file.split("/dist/").at(-1) : file.split("node_modules/").at(-1).split("/")[0];
        break;
      }
    }
    hits.set(group, (hits.get(group) ?? 0) + node.hitCount);
  }
  const total = [...hits.values()].reduce((a,b) => a+b, 0);
  const idle = hits.get("(idle)") ?? 0;
  hits.delete("(idle)");
  console.log(label, "muestras no idle", total-idle, "idle", idle,
    [...hits].sort((a,b) => b[1]-a[1]).slice(0,12));
  const stacks = new Map();
  for (const node of nodes) {
    if (!node.hitCount) continue;
    for (let n = node; n; n = parents.get(n.id)) {
      const f = n.callFrame.functionName;
      if (["createAuth", "router", "getGooglePublicKeys", "verifyGoogleIdToken", "jwtVerify",
        "getEndpoints", "createRouter$1", "onRequestRateLimit", "onResponseRateLimit"].includes(f)) {
        stacks.set(f, (stacks.get(f) ?? 0) + node.hitCount);
        break;
      }
    }
  }
  console.log(label, "marcos síncronos más próximos", Object.fromEntries(stacks));
}
let source;
const sources = entry.split("\n").map(line => {
  if (/^\/\/ (?:\.\.\/\.\.\/node_modules\/|src\/)/.test(line)) source = line.slice(3);
  return source;
});

const dir = mkdtempSync(".wrangler/profile-");
let mf, profiler;
try {
  cpSync(".wrangler/validation-build/test-db/v3", dir, { recursive: true });
  let jwks = 0, exchanges = 0;
  const options = convertV4MiniflareOptions({
    cf: false, modulesRoot: server, modules, resourcePersistencePath: resolve(dir),
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    ...(mode === "--v8" && { inspectorPort: 0, inspectorHost: "127.0.0.1" }),
    d1Databases: { DB: dbId },
    bindings: { ...google.bindings, VALIDATION_ORIGIN: origin, VALIDATION_GATE: gate, VALIDATION_AUTH_SECRET: random() },
    outboundService(req) {
      if (req.url.endsWith("/certs")) jwks++; else exchanges++;
      return google.respond(req);
    },
  });
  mf = new Miniflare(options);
  const db = await mf.getD1Database("DB");
  assert.equal(await db.prepare("SELECT count(*) n FROM user").first("n"), 0);
  if (micro && restart) {
    for (let i = 0; i < 8; i++) {
      for (const label of ["init", "router"]) {
        await mf.dispose();
        mf = new Miniflare(options);
        await mf.ready;
        await mf.dispatchFetch(`${origin}/empty/1`);
        for (const position of [1, 2, 3]) {
          const response = await measure(`${label} ${position}`, () => mf.dispatchFetch(`${origin}/${label}/1`));
          assert.equal(response.status, 204);
        }
      }
    }
    report();
  } else if (micro) {
    for (const count of [1, 20]) {
      for (let i = 0; i < 30; i++) {
        for (const label of ["empty", "init", "router", "jwks", "d1"]) {
          const r = await measure(`${label} ×${count}`, () => mf.dispatchFetch(`${origin}/${label}/${count}`));
          assert.equal(r.status, 204);
        }
      }
    }
    report();
  } else {
    if (mode === "--v8") profiler = await inspector(mf);
    const cookies = r => r.headers.getSetCookie().map(v => v.split(";")[0]).join("; ");
    const request = async (path, ip, cookie, body) => {
      const r = await mf.dispatchFetch(origin + path, { redirect: "manual", body,
        method: body === undefined ? "GET" : "POST",
        headers: { origin, cookie, "cf-connecting-ip": `192.0.2.${ip}`,
          ...(body !== undefined && { "content-type": "application/x-www-form-urlencoded" }) } });
      assert.equal(r.status, 303, path.split("?")[0]);
      return r;
    };
    const ticket = cookies(await request("/login", 1, "", `gate=${gate}`));
    await db.prepare("INSERT INTO user(id,name,email,role,status) VALUES(?,'Test',?,'admin','pending')")
      .bind(randomUUID(), "synthetic.admin@gmail.com").run();
    async function stage(label, rows, op, sample) {
      if (sample) await profiler?.call("start");
      for (const row of rows) {
        const r = await op(row);
        row.cookie = `${ticket}; ${cookies(r)}`;
        if (label === "inicio") row.params = new URL(r.headers.get("location")).searchParams;
        if (mode === "--queries") console.log(label, r.headers.get("X-Ops"));
      }
      if (sample && profiler) summarize(label, (await profiler.call("stop")).profile);
    }
    if (mode === "--bench") {
      // Primera visita a cada ruta tras recrear el proceso; excluir el arranque de Miniflare.
      // La misma cuenta ya vinculada y la misma puerta firmada persisten en cada reinicio.
      let ip = 1;
      for (let i = 0; i <= 8; i++) {
        if (i) {
          await mf.dispose();
          mf = new Miniflare(options);
          await mf.ready;
          await mf.dispatchFetch(`${origin}/login`, { headers: { cookie: ticket } });
        }
        for (const label of i ? ["primera", "segunda", "tercera"] : ["semilla"]) {
          // Clave sintética nueva en todas las posiciones: misma rama de rate_limit.
          ip++;
          const start = await measure(`inicio ${label}`, () => request("/api/auth/sign-in/social", ip, ticket, ""));
          const params = new URL(start.headers.get("location")).searchParams;
          const query = new URLSearchParams({ code: google.issue(params), state: params.get("state") });
          const session = await measure(`callback ${label}`, () =>
            request(`/api/auth/callback/google?${query}`, ip, `${ticket}; ${cookies(start)}`));
          await measure(`logout ${label}`, () =>
            request("/api/auth/sign-out", ip, `${ticket}; ${cookies(session)}`, ""));
        }
        const copy = await mf.getD1Database("DB");
        assert.equal(await copy.prepare("SELECT count(*) n FROM session").first("n"), 0);
        assert.equal(await copy.prepare("SELECT count(*) n FROM account").first("n"), 1);
      }
      report();
    }
    const batches = { "--queries": [1, 1], "--v8": [10, 100], "--bench": [] };
    for (const size of batches[mode]) {
      const sample = size === 100;
      const rows = Array.from({ length: size }, (_, i) => ({ ip: (sample ? 20 : 2) + i }));
      await stage("inicio", rows, r => request("/api/auth/sign-in/social", r.ip, ticket, ""), sample);
      for (const r of rows) r.path = `/api/auth/callback/google?${new URLSearchParams({
        code: google.issue(r.params), state: r.params.get("state"),
      })}`;
      jwks = exchanges = 0;
      await stage("callback", rows, r => request(r.path, r.ip, r.cookie), sample);
      console.log("callbacks", size, "JWKS", jwks, "canjes", exchanges);
      assert.equal(await db.prepare("SELECT count(*) n FROM session").first("n"), size);
      await stage("logout", rows, r => request("/api/auth/sign-out", r.ip, r.cookie, ""), sample);
      assert.equal(await db.prepare("SELECT count(*) n FROM session").first("n"), 0);
    }
  }
} finally {
  profiler?.close();
  await mf?.dispose();
  rmSync(dir, { recursive: true, force: true });
}
