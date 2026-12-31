import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mediaBucket, signPut } from "../src/lib/storage/sign.ts";
import { application, checkWorker, cors, origin, runtimeSecrets, worker } from "./config.mjs";
import { prepare } from "./prepare.mjs";
import { baseline, intent } from "./release.mjs";
import { recoveryPoint, RecoveryError } from "./time-travel.mjs";
import { bridgeSql, current, definitions, legacy, schema, source } from "./upgrade.mjs";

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

async function database(files) {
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
  assert.deepEqual(names.map(r => r.name), files === legacy ? legacy : [...legacy, ...current]);
  const condition = files === legacy ? source : `(SELECT count(*) FROM active_google WHERE role='admin')=1
    AND (SELECT count(*) FROM account)=1 AND NOT EXISTS(SELECT 1 FROM projects)
    AND NOT EXISTS(SELECT 1 FROM project_revisions) AND NOT EXISTS(SELECT 1 FROM assets)`;
  assert.deepEqual(await read(`SELECT (${condition}) AS ok`), [{ ok: 1 }]);
}

async function inventory(previous) {
  const info = await api(db);
  assert.ok(info.version === "production" && info.name === application);
  assert.ok((await api("workers/subdomain")).subdomain === env.WORKERS_SUBDOMAIN);
  const { bindings } = await api(`${script}/settings`);
  const { deployments } = await api(`${script}/deployments`);
  const versions = deployments[0].versions.map(v => ({ id: v.version_id, percentage: v.percentage }));
  const state = { account, worker, bindings, versions, databases: [info] };
  checkWorker(state, env, previous ? baseline : versions[0].id, previous);
  if (!previous) assert.notEqual(versions[0].id, baseline);
  const has = (type, name, value) => bindings.some(b => b.type === type && b.name === name &&
    (value === undefined || b.text === value));
  for (const [type, name, value] of [["assets", "ASSETS"], ["plain_text", "GOOGLE_CLIENT_ID", env.GOOGLE_CLIENT_ID],
    ["plain_text", "VALIDATION_ORIGIN", origin]]) {
    if (!has(type, name, value)) throw new Error(`Binding ${name}`);
  }
  for (const key of ["VALIDATION_GATE", "VALIDATION_AUTH_SECRET", "GOOGLE_CLIENT_SECRET"]) {
    assert.ok(has("secret_text", key));
  }
  if (!previous) {
    for (const key of Object.keys(runtimeSecrets(env))) assert.ok(has("secret_text", key));
    assert.ok(has("plain_text", "AUTH_ORIGIN", origin) && has("plain_text", "MEDIA_BUCKET_NAME", mediaBucket));
  }
  return state;
}

// El operador confirma Standard y acceso privado. S3 sólo consulta este bucket.
async function storage(secrets) {
  const endpoint = `https://${account}.r2.cloudflarestorage.com`;
  const access = secrets.MEDIA_ACCESS_ID, secret = secrets.MEDIA_ACCESS_SECRET;
  assert.ok(/^[a-zA-Z0-9]+$/.test(access) && /^[a-zA-Z0-9+/=_-]+$/.test(secret));
  const list = spawnSync("curl", ["-q", "-fsS", "--max-time", "20", "--aws-sigv4", "aws:amz:auto:s3",
    "--header", `x-amz-content-sha256: ${digest("")}`, "--config", "-",
    `${endpoint}/${mediaBucket}?list-type=2&max-keys=1`], {
    input: `user = "${access}:${secret}"\n`, encoding: "utf8", env: { PATH: env.PATH },
  });
  assert.ok(list.status === 0 && list.stdout.includes("<KeyCount>0</KeyCount>"));
  console.log("OK · S3 del bucket autorizado, sin objetos");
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
  return { name: mediaBucket, storageClass: "Standard", public: false, objects: 0, cors: [cors] };
}

function wrangler(args, secrets) {
  const cli = ["node_modules/.bin/wrangler", ...args, "--config", "dist/server/wrangler.json"];
  const child = { PATH: env.PATH, HOME: env.HOME, CI: "1", WRANGLER_SEND_METRICS: "false",
    CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN };
  // Bash entrega el JSON por una tubería real; no se persiste ni aparece en argv.
  const result = secrets
    ? spawnSync("bash", ["-ec", 'printf %s "$payload" | "$@" --secrets-file /dev/stdin', "deploy", ...cli],
      { env: { ...child, payload: JSON.stringify(secrets) }, stdio: "ignore" })
    : spawnSync(cli[0], cli.slice(1), { env: child, stdio: "ignore" });
  assert.equal(result.status, 0);
}

async function tip() {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/git/ref/heads/refactor/cloudflare`,
    { ...options(), headers: { Authorization: `Bearer ${env.GH_TOKEN}` } });
  assert.ok(res.ok && (await res.json()).object.sha === env.GITHUB_SHA);
}

let phase = "autorización";
try {
  const action = intent(env);
  assert.ok(/^[a-f0-9]{32}$/.test(account) && env.CLOUDFLARE_API_TOKEN && env.GH_TOKEN);
  const secrets = runtimeSecrets(env);
  await tip();
  phase = "Worker, versión, Google y bindings";
  const state = await inventory(true);
  phase = "origen D1";
  await database(legacy);
  phase = "R2 privado y preflight CORS";
  state.bucket = await storage(secrets);
  phase = "paquete integrado";
  prepare("dist", env, state);
  wrangler(["deploy", "--dry-run"], secrets);
  console.log("OK · destino, configuración Google, D1, lectura S3, CORS y paquete integrado");
  if (action === "integrate") {
    phase = "punta de rama y versión previa";
    await tip();
    await inventory(true);
  }
  phase = "ventana y Time Travel";
  const point = await recoveryPoint(read, timestamp =>
    api(`${db}/time_travel/bookmark?timestamp=${encodeURIComponent(timestamp)}`));
  phase = "preparación del lote con control de escrituras";
  const sql = bridgeSql(point.state);
  console.log("OK · Time Travel reproducible e inventario D1 estable");
  if (action === "integrate") {
    phase = "registro del punto privado de recuperación";
    const record = `Time Travel UTC ${point.timestamp} · SHA-256 del bookmark ${point.fingerprint}`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${record}\n`);
    console.log(record);
    const file = join(env.RUNNER_TEMP, "bridge.sql");
    writeFileSync(file, sql, { flag: "wx", mode: 0o600 });
    phase = "importación D1; comprobar el estado antes de cualquier reintento";
    wrangler(["d1", "execute", application, "--remote", "--yes", "--file", file]);
    phase = "validación posterior de D1";
    await database(current);
    phase = "publicación integrada";
    wrangler(["deploy", "--keep-vars"], secrets);
    phase = "verificación del Worker publicado";
    await inventory(false);
    for (const [path, status] of [["/admin/projects", 303], ["/preview/ar-lit", 404], ["/preview/ar-plain", 404]]) {
      const res = await fetch(origin + path, { ...options(), redirect: "manual" });
      assert.ok(res.status === status && res.headers.get("cache-control")?.includes("no-store"));
      if (status === 303) assert.equal(res.headers.get("location"), "/login");
    }
    console.log("OK · actualización y despliegue integrados");
  }
} catch (error) {
  if (error instanceof RecoveryError) console.error(error.message);
  const line = error.stack?.match(/intervention\.mjs:(\d+):/)?.[1];
  if (line) console.error(`Control ${line}`);
  console.error(`Intervención detenida: ${phase}.`);
  process.exitCode = 1;
}
