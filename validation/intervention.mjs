import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mediaBucket, signPut } from "../src/lib/storage/sign.ts";
import { application, checkWorker, corsFor, runtimeSecrets, worker } from "./config.mjs";
import { prepare } from "./prepare.mjs";
import { baseline, intent } from "./release.mjs";
import { current, definitions, legacy, schema } from "./upgrade.mjs";

const env = process.env;
const account = env.CLOUDFLARE_ACCOUNT_ID;
const db = `d1/database/${env.D1_DATABASE_ID}`;
const script = `workers/scripts/${worker}`;
const digest = text => createHash("sha256").update(text).digest("hex");
const options = () => ({ redirect: "error", signal: AbortSignal.timeout(20000) });

async function api(path, sql) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, {
    ...options(), headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "Content-Type": "application/json" },
    ...(sql && { method: "POST", body: JSON.stringify({ sql }) }),
  });
  const body = await res.json();
  if (!res.ok || !body.success || !body.result) {
    console.error(`Cloudflare HTTP ${res.status}, código ${Number(body.errors?.[0]?.code)}`);
    throw new Error("Cloudflare");
  }
  return body.result;
}

async function read(sql) {
  assert.ok(/^(SELECT |PRAGMA (quick_check|foreign_key_check)$)/.test(sql));
  const result = await api(`${db}/query`, sql);
  assert.ok(result.length === 1 && result[0].success);
  return result[0].results;
}

async function database(files = current) {
  const actual = await read(schema);
  const expected = definitions(files);
  const differences = expected.filter(e => !actual.some(a => a.name === e.name && a.sql === e.sql));
  if (differences.length || actual.length !== expected.length) {
    console.error(`DDL: ${actual.length} definiciones; revisar ${differences.map(d => d.name).join(", ")}`);
  }
  assert.deepEqual(actual, expected);
  assert.deepEqual(await read("PRAGMA quick_check"), [{ quick_check: "ok" }]);
  assert.deepEqual(await read("PRAGMA foreign_key_check"), []);
  const names = await read("SELECT name FROM d1_migrations ORDER BY id");
  assert.deepEqual(names.map(r => r.name), [...legacy, ...files]);
  assert.deepEqual(await read("SELECT EXISTS(SELECT 1 FROM active_google WHERE role='admin') AS ok"), [{ ok: 1 }]);
}

async function inventory() {
  const info = await api(db);
  assert.ok(info.version === "production" && info.name === application);
  assert.ok((await api("workers/subdomain")).subdomain === env.WORKERS_SUBDOMAIN);
  const { bindings } = await api(`${script}/settings`);
  const { deployments } = await api(`${script}/deployments`);
  const versions = deployments[0].versions.map(v => ({ id: v.version_id, percentage: v.percentage }));
  const origin = bindings.find(b => b.type === "plain_text" && b.name === "AUTH_ORIGIN")?.text;
  corsFor(origin);
  const state = { account, worker, bindings, versions, databases: [info], origin };
  checkWorker(state, env, versions[0].id, false);
  assert.notEqual(versions[0].id, baseline);
  const has = (type, name, value) => bindings.some(b => b.type === type && b.name === name &&
    (value === undefined || b.text === value));
  for (const [type, name, value] of [["assets", "ASSETS"], ["plain_text", "GOOGLE_CLIENT_ID", env.GOOGLE_CLIENT_ID]]) {
    if (!has(type, name, value)) throw new Error(`Binding ${name}`);
  }
  for (const key of Object.keys(runtimeSecrets(env))) assert.ok(has("secret_text", key));
  assert.ok(has("plain_text", "AUTH_ORIGIN", origin) && has("plain_text", "MEDIA_BUCKET_NAME", mediaBucket));
  return state;
}

// El operador confirma Standard y acceso privado. S3 sólo consulta este bucket.
async function storage(secrets, origin) {
  const cors = corsFor(origin);
  const endpoint = `https://${account}.r2.cloudflarestorage.com`;
  const access = secrets.MEDIA_ACCESS_ID, secret = secrets.MEDIA_ACCESS_SECRET;
  assert.ok(/^[a-zA-Z0-9]+$/.test(access) && /^[a-zA-Z0-9+/=_-]+$/.test(secret));
  const list = spawnSync("curl", ["-q", "-fsS", "--max-time", "20", "--aws-sigv4", "aws:amz:auto:s3",
    "--header", `x-amz-content-sha256: ${digest("")}`, "--config", "-",
    `${endpoint}/${mediaBucket}?list-type=2&max-keys=1`], {
    input: `user = "${access}:${secret}"\n`, encoding: "utf8", env: { PATH: env.PATH },
  });
  assert.ok(list.status === 0 && /<KeyCount>[01]<\/KeyCount>/.test(list.stdout));
  console.log("R2 sin objetos:", list.stdout.includes("<KeyCount>0</KeyCount>"));
  const put = signPut({ endpoint, bucket: mediaBucket, access, secret }, `pending/${randomUUID()}`,
    "image/png", 1, Math.floor(Date.now() / 1000) + 60);
  const res = await fetch(put.url, { ...options(), method: "OPTIONS", headers: {
    Origin: origin, "Access-Control-Request-Method": "PUT",
    "Access-Control-Request-Headers": "content-type,if-none-match",
  } });
  console.log(`OPTIONS R2 · HTTP ${res.status}`);
  assert.ok(res.ok && res.headers.get("access-control-allow-origin") === origin);
  const allowed = name => res.headers.get(`access-control-allow-${name}`)?.toLowerCase().split(/,\s*/);
  assert.ok(allowed("methods")?.includes("put") &&
    cors.allowed.headers.every(h => allowed("headers")?.includes(h.toLowerCase())));
  return { name: mediaBucket, storageClass: "Standard", public: false, cors: [cors] };
}

function wrangler(...args) {
  args.push("--config", "dist/server/wrangler.json");
  const child = { PATH: env.PATH, HOME: env.HOME, CI: "1", WRANGLER_SEND_METRICS: "false",
    CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN };
  // Wrangler conserva los secretos existentes; aquí no se vuelven a suministrar.
  const result = spawnSync("node_modules/.bin/wrangler", args, { env: child, stdio: "ignore" });
  assert.equal(result.status, 0);
}

async function tip() {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/git/ref/heads/refactor/cloudflare`,
    { ...options(), headers: { Authorization: `Bearer ${env.GH_TOKEN}` } });
  assert.ok(res.ok && (await res.json()).object.sha === env.GITHUB_SHA);
}

async function smoke(origin) {
  const media = `/media/private/${randomUUID()}/${randomUUID()}.mp4`;
  for (const [path, status] of [["/login", 200], ["/admin/projects", 303], ["/admin/users", 303],
    ["/api/auth/session", 401], [media, 401], ["/preview/ar-lit", 404], ["/preview/ar-plain", 404]]) {
    const res = await fetch(origin + path, { ...options(), redirect: "manual",
      headers: path === media ? { Range: "bytes=0-7" } : {} });
    assert.ok(res.status === status && res.headers.get("cache-control")?.includes("no-store"));
    if (status === 303) assert.equal(res.headers.get("location"), "/login");
    if (path === "/login") {
      const html = await res.text();
      assert.ok(html.includes('action="/api/auth/sign-in/social"') && !html.includes('type="password"'));
    } else await res.body?.cancel();
  }
}

// Solo la transición desde la versión con clave aprobada. No modificar otros secretos.
async function retireGate(state) {
  for (const name of ["AUTH_GATE", "VALIDATION_GATE"]) {
    if (!state.bindings.some(b => b.type === "secret_text" && b.name === name)) continue;
    const active = await inventory();
    assert.equal(active.versions[0].id, state.versions[0].id);
    const result = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/${script}/secrets/${name}`,
      { ...options(), method: "DELETE", headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } });
    assert.ok(result.ok && (await result.json()).success);
    state = await inventory();
    assert.ok(!state.bindings.some(b => b.name === name));
  }
  return state;
}

let phase = "autorización";
try {
  const action = intent(env);
  const migrate = !!env.COMMERCIAL_APP_SHA;
  if (migrate) {
    assert.equal(env.COMMERCIAL_APP_SHA, "603a351020601524e24051dd24f21b0baa90f25f");
    assert.equal(action, "deploy");
    process.chdir(env.APP_ROOT);
    console.log("Aplicación fijada:", env.COMMERCIAL_APP_SHA);
  }
  assert.ok(/^[a-f0-9]{32}$/.test(account) && env.CLOUDFLARE_API_TOKEN && env.GH_TOKEN);
  const secrets = runtimeSecrets(env);
  await tip();
  phase = "Worker, versión, Google y bindings";
  const state = await inventory();
  const version = digest(state.versions[0].id);
  console.log("Versión Worker (huella)", version);
  if (action === "deploy") assert.ok(env.CONFIRM_INTEGRATION === `deploy:${env.GITHUB_SHA}:${version}`);
  phase = "origen D1";
  await database(migrate ? current.slice(0, -1) : current);
  phase = "R2 privado y preflight CORS";
  state.bucket = await storage(secrets, state.origin);
  phase = "paquete integrado";
  prepare("dist", env, state);
  wrangler("deploy", "--keep-vars", "--dry-run");
  console.log("OK · destino, configuración Google, D1, lectura S3, CORS y paquete integrado");
  if (action === "deploy") {
    phase = "punta de rama y versión previa";
    await tip();
    assert.ok(digest((await inventory()).versions[0].id) === version);
    if (migrate) {
      phase = "0006: inventario, Time Travel e importación atómica";
      const { migrateCommercial } = await import("./commercial.mjs");
      await migrateCommercial(read, timestamp =>
        api(`${db}/time_travel/bookmark?timestamp=${encodeURIComponent(timestamp)}`),
        file => wrangler("d1", "execute", application, "--remote", "--yes", "--file", file));
      phase = "0006: esquema, historial e integridad";
      await database();
      await tip();
      assert.ok(digest((await inventory()).versions[0].id) === version);
      console.log("OK · 0006, diez migraciones, esquema, integridad y referencias");
    }
    phase = "publicación integrada";
    wrangler("deploy", "--keep-vars");
    phase = "verificación del Worker publicado";
    let active = await inventory();
    assert.notEqual(digest(active.versions[0].id), version);
    assert.equal(active.origin, state.origin);
    await smoke(active.origin);
    if (version === "546f0938f9de97f7dd4a110889f8f74e005ebfcc1e7b72fe494779eb48691d67") {
      phase = "retirada de las claves experimentales";
      active = await retireGate(active);
      assert.equal(active.origin, state.origin);
      await smoke(active.origin);
      const [counts] = await read(`SELECT (SELECT count(*) FROM projects) AS projects,
        (SELECT count(*) FROM assets) AS assets, (SELECT count(*) FROM active_google WHERE role='admin') AS admins`);
      console.log("Acceso Google y denegación anónima OK; inventario", counts);
    }
    console.log("Nueva versión Worker (huella)", digest(active.versions[0].id));
    console.log("OK · actualización y despliegue integrados");
  }
} catch (error) {
  const line = error.stack?.match(/intervention\.mjs:(\d+):/)?.[1];
  if (line) console.error(`Control ${line}`);
  console.error(`Intervención detenida: ${phase}.`);
  process.exitCode = 1;
}
