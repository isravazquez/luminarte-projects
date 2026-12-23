// Exclusivo de 1F.2. Ningún script npm ejecuta este archivo.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { AwsClient } from "aws4fetch";
import { chromium } from "playwright";

const mode = process.argv[2];
if (!["--remote-web", "--remote-auth", "--remote-put"].includes(mode)) throw new Error("Falta modo remoto explícito");
const read = file => JSON.parse(readFileSync(`.wrangler/staging-build/${file}`, "utf8"));
const origin = read("dist/server/wrangler.json").vars.STAGING_ORIGIN;
assert.match(origin, /^https:\/\/luminarte-projects-staging\.[a-z0-9-]+\.workers\.dev$/);
const request = (path, init) => fetch(origin + path, { ...init, redirect: "error" });
const credentials = () => JSON.parse(readFileSync(0, "utf8"));
const digest = data => createHash("sha256").update(data).digest("hex");

async function web() {
  for (const path of ["/api/health", "/api/media", "/login", "/ssr", "/files", "/protected", "/api/auth/session"]) {
    assert.equal((await request(path)).status, 404);
  }
  for (const model of ["lit", "plain"]) {
    const response = await request(`/preview/ar-${model}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
    assert.match(await response.text(), /<model-viewer /);
  }
  for (const item of read("objects.json")) {
    assert.equal((await request(`/media/${item.draft}`)).status, 404);
    const path = `/media/${item.key}`;
    const head = await request(path, { method: "HEAD" });
    assert.equal(head.headers.get("content-type"), item.mime);
    assert.equal(Number(head.headers.get("content-length")), item.size);
    const part = await request(path, { headers: { Range: "bytes=0-15", Origin: "https://example.invalid" } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("access-control-allow-origin"), "*");
    assert.equal(part.headers.get("content-range"), `bytes 0-15/${item.size}`);
    assert.equal(digest(new Uint8Array(await (await request(path)).arrayBuffer())), item.sha);
  }
}

async function login() {
  const { email, password, gate } = credentials();
  const headers = { origin, "content-type": "application/json", "X-Staging-Secret": gate };
  const signed = await request("/api/auth/sign-in/email", {
    method: "POST", headers, body: JSON.stringify({ email, password }),
  });
  console.log("login", signed.status);
  assert.equal(signed.status, 200);
  headers.cookie = signed.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  assert.equal((await request("/api/auth/session", { headers })).status, 204);
  assert.equal((await request("/api/auth/sign-out", { method: "POST", headers, body: "{}" })).status, 200);
  assert.equal((await request("/api/auth/session", { headers })).status, 401);
}

async function upload() {
  const { account, accessKeyId, secretAccessKey } = credentials();
  assert.match(account, /^[a-f0-9]{32}$/);
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto", retries: 0 });
  const target = `https://${account}.r2.cloudflarestorage.com/luminarte-projects-staging-private/pending/${randomUUID()}.glb`;
  const data = readFileSync("../../tests/fixtures/baseline/lit.glb");
  const mime = "model/gltf-binary";
  const signed = await client.sign(`${target}?X-Amz-Expires=300`, {
    method: "PUT", headers: { "Content-Type": mime }, aws: { signQuery: true, allHeaders: true },
  });
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ serviceWorkers: "block" });
    // Documento vacío en el origen exacto de staging. Solo el PUT y preflight salen a R2.
    await page.route(`${origin}/`, route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
    await page.goto(origin);
    const put = type => page.evaluate(async ({ url, type, bytes }) => {
      const response = await fetch(url, { method: "PUT", credentials: "omit", redirect: "error",
        headers: { "Content-Type": type }, body: new Uint8Array(bytes) });
      return { status: response.status, etag: !!response.headers.get("etag") };
    }, { url: signed.url, type, bytes: [...data] });
    const result = await put(mime);
    assert.equal(result.status, 200);
    assert.ok(result.etag);
    const invalid = await put("image/png").catch(() => null);
    if (invalid) assert.equal(invalid.status, 403);
    else console.log("Rechazo MIME opaco en navegador; confirmar por S3");
    const head = await client.fetch(target, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get("content-length")), data.length);
    assert.equal(head.headers.get("content-type"), mime);
    const stored = await client.fetch(target);
    assert.equal(stored.status, 200);
    assert.equal(digest(new Uint8Array(await stored.arrayBuffer())), digest(data));
  } finally {
    await browser.close();
    assert.ok((await client.fetch(target, { method: "DELETE" })).ok);
  }
}

try {
  if (mode === "--remote-web") await web();
  if (mode === "--remote-auth") await login();
  if (mode === "--remote-put") await upload();
  console.log("OK", mode);
} catch {
  // No volcar errores de red que podrían contener la firma o cabeceras.
  console.error("Falló", mode, "· revisar métricas y limpieza de staging");
  process.exitCode = 1;
}
