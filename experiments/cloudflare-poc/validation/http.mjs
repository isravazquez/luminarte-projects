import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const shared = [];
for (const slug of ["lit", "plain"]) {
  const model = `/examples/${slug}.glb`;
  const fixture = readFileSync(new URL(`../../../tests/fixtures/baseline/${slug}.glb`, import.meta.url));
  shared.push({
    path: `/preview/ar-${slug}`, status: 200,
    verify(headers, body) {
      assert.match(headers.get("content-type") ?? "", /^text\/html(?:;|$)/i, "MIME HTML incorrecto");
      assert.match(headers.get("x-robots-tag") ?? "", /\bnoindex\b/i, "Falta noindex");
      const html = body.toString();
      assert.ok(html.includes(model) && html.includes("/examples/test.mp4") === (slug === "lit"),
        "Contenido SSR inesperado");
    },
  }, {
    path: model, status: 200,
    verify(headers, body) {
      assert.match(headers.get("content-type") ?? "", /^model\/gltf-binary(?:;|$)/i, "MIME GLB incorrecto");
      assert.ok(body.equals(fixture), "GLB distinto del original");
    },
  });
}
function blocked(path) {
  return {
    path, status: 404,
    verify(headers, body) {
      assert.match(headers.get("cache-control") ?? "", /\bno-store\b/i, "Bloqueo sin no-store");
      assert.equal(body.length, 0, "Se esperaba un bloqueo sin contenido");
    },
  };
}

shared.push(...["/api/health", "/api/media", "/api/auth/session", "/protected", "/files", "/ssr"].map(blocked));
const profiles = {
  legacy: [...shared, blocked("/login")],
  google: [...shared, blocked("/protected/admin"), blocked("/api/auth/callback/google"), {
    path: "/login", status: 200,
    verify(headers, body) {
      assert.match(headers.get("cache-control") ?? "", /no-store/i);
      assert.match(headers.get("x-robots-tag") ?? "", /noindex/i);
      assert.ok(body.includes('name="gate"') && !body.includes("<script") && !headers.has("set-cookie"));
    },
  }],
};

const transient = new Set([408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const network = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

export async function verifyHttp(subdomain, { profile = "google", request = fetch, now = () => performance.now(),
  wait = sleep, log = console.log } = {}) {
  assert.match(subdomain, /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/);
  assert.ok(Object.hasOwn(profiles, profile), "Perfil HTTP desconocido");
  const checks = profiles[profile];
  const origin = `https://luminarte-projects.${subdomain}.workers.dev`;
  const start = now();
  const remaining = () => 120_000 - (now() - start);
  for (const { path, status, verify } of checks) {
    const timeout = () => new Error(`${path}: presupuesto global de 120 s agotado`);
    for (let attempt = 1; ; attempt++) {
      const budget = Math.floor(remaining());
      if (budget <= 0) throw timeout();
      const signal = AbortSignal.timeout(Math.min(10_000, budget));
      let response, body, failure;
      try {
        response = await request(origin + path, { method: "GET", redirect: "manual", signal });
        body = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        failure = signal.aborted ? "ETIMEDOUT" : error.cause?.code ?? "NETWORK_ERROR";
      }
      const code = response?.status;
      const info = `${path} HTTP=${code ?? "000"} intento=${attempt} transcurrido=${Math.round(now() - start)}ms`;
      if (remaining() <= 0) {
        log(`${info} límite agotado`);
        throw timeout();
      }
      if (!failure && code === status) {
        log(info);
        try {
          verify(response.headers, body);
        } catch {
          throw new Error(`${path}: respuesta inesperada`);
        }
        break;
      }
      const retry = failure ? network.has(failure) : transient.has(code) || (code === 404 && status === 200);
      log(`${info} ${failure ?? ""} ${retry ? "transitorio" : "definitivo"}`);
      if (!retry) throw new Error(`${path}: se esperaba HTTP ${status}, recibido ${failure ?? code}`);
      const delay = Math.min(1000 * 2 ** (attempt - 1), 15_000);
      if (delay >= remaining()) throw timeout();
      await wait(delay);
    }
  }
  log(`OK · ${checks.length} rutas verificadas`);
}

if (import.meta.main) {
  assert.equal(process.argv.length, 3, "Indicar perfil legacy o google");
  await verifyHttp(process.env.WORKERS_SUBDOMAIN, { profile: process.argv[2] });
}
