import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

// Misma secuencia en Miniflare y en la futura prueba manual. No mostrar cookies ni cuerpos.
export async function exercise(send, origin, { email, password, gate }) {
  const headers = { origin, "content-type": "application/json", "X-Validation-Secret": gate };
  async function check(path, status, credentials) {
    const response = await send(origin + path, {
      method: credentials ? "POST" : "GET", headers, redirect: "error",
      body: credentials ? JSON.stringify(credentials) : undefined,
    });
    console.log(new Date().toISOString(), path, response.status);
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    return response;
  }
  await check("/protected", 401);
  const login = "/api/auth/sign-in/email";
  const denied = await check(login, 401, { email, password: randomBytes(32).toString("hex") });
  assert.ok(!denied.headers.has("set-cookie"));
  const signed = await check(login, 200, { email, password });
  assert.ok(!(await signed.text()));
  const cookies = signed.headers.getSetCookie();
  assert.ok(cookies.some(c => /HttpOnly/i.test(c) && /Secure/i.test(c) && /SameSite=Lax/i.test(c)));
  headers.cookie = cookies.map(c => c.split(";")[0]).join("; ");
  await check("/api/auth/session", 204);
  const resource = await check("/protected", 200);
  assert.equal((await resource.json()).authorized, true);
  await check("/api/auth/sign-out", 200, {});
  // Reutilizar deliberadamente la cookie anterior para verificar revocación en D1.
  await check("/api/auth/session", 401);
  await check("/protected", 401);
}

if (import.meta.main) {
  const [mode, subdomain] = process.argv.slice(2);
  assert.ok(mode === "--remote" && /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(subdomain ?? "") && !process.stdin.isTTY);
  try {
    const operator = JSON.parse(readFileSync(0, "utf8"));
    assert.ok(operator.email && operator.password?.length >= 24 && operator.gate?.length === 64);
    await exercise(fetch, `https://luminarte-projects.${subdomain}.workers.dev`, operator);
  } catch {
    console.error("Prueba de autenticación interrumpida; revisar el último estado y Workers Logs.");
    process.exitCode = 1;
  }
}
