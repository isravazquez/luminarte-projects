import { handle } from "@astrojs/cloudflare/handler";
import { createHmac, timingSafeEqual } from "node:crypto";
import { authorizedSession, createAuth } from "./auth/options";

const callback = "/api/auth/callback/google";
const start = "/api/auth/sign-in/social";
const logout = "/api/auth/sign-out";
const routes = new Map([
  [start, "POST"], [logout, "POST"], [callback, "GET"], ["/api/auth/session", "GET"],
  ["/protected", "GET"], ["/protected/admin", "GET"],
]);
const privateHeaders = {
  "Cache-Control": "private, no-store", "Referrer-Policy": "same-origin", "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
};
const empty = (status = 404) => new Response(null, { status, headers: privateHeaders });
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieName = "__Host-validation";
const ttl = 900;
const page = (content: string) => new Response(`<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Luminarte · Validación</title>
<main><h1>Luminarte · Validación</h1>${content}</main></html>`,
  { headers: { ...privateHeaders, "Content-Type": "text/html; charset=utf-8" } });

async function authenticate(request: Request, env: Env, url: URL) {
  const { VALIDATION_GATE: gate, VALIDATION_AUTH_SECRET: secret, VALIDATION_ORIGIN: origin } = env;
  if (!gate || !secret || gate.length < 32 || secret.length < 32 || gate === secret ||
      !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return empty();
  const path = url.pathname;
  const post = request.method === "POST";
  if (post && (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded" ||
      Number(request.headers.get("content-length") ?? (request.body ? Infinity : 0)) > 256)) return empty();
  const now = Math.floor(Date.now() / 1000);
  const sign = (expires: string) => createHmac("sha256", gate).update(`validation:${origin}:${expires}`).digest("hex");
  const headers = new Headers(privateHeaders);
  if (path === callback) headers.set("Referrer-Policy", "no-referrer");
  if (path === "/login" && post) {
    const input = new URLSearchParams(await request.text());
    if (!equal(input.get("gate") ?? "", gate)) return empty();
    const expires = String(now + ttl);
    headers.set("Set-Cookie", `${cookieName}=${expires}.${sign(expires)}; Path=/; Max-Age=${ttl}; Secure; HttpOnly; SameSite=Lax`);
    headers.set("Location", "/login");
    return new Response(null, { status: 303, headers });
  }
  const cookie = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-validation=(\d{10})\.([a-f0-9]{64})(?:;|$)/);
  if (!cookie || +cookie[1] <= now || +cookie[1] > now + ttl || !equal(sign(cookie[1]), cookie[2])) {
    return path === "/login" ? page(`<form method="post" autocomplete="off"><label>Clave de validación
      <input name="gate" type="password" required autocomplete="off"></label><button>Continuar</button></form>`) : empty();
  }
  if (path === "/login") return page(`<form method="post" action="${start}"><button>Continuar con Google</button></form>
    <a href="/protected">Comprobar acceso</a><form method="post" action="${logout}"><button>Cerrar sesión</button></form>`);
  if (post && await request.text() !== "") return empty();
  if (path === callback) {
    const q = url.searchParams;
    const allowed = ["state", "code", "error", "error_description", "scope", "authuser", "prompt", "hd", "iss"];
    if (!q.get("state") || !!q.get("code") === !!q.get("error") ||
        (q.has("iss") && q.get("iss") !== "https://accounts.google.com") ||
        [...q.keys()].some(k => !allowed.includes(k) || q.getAll(k).length !== 1)) return empty(400);
  }
  const auth = createAuth(env.DB, origin, secret, { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET });
  if (!post && path !== callback) {
    const session = await authorizedSession(auth, env.DB, request.headers);
    if (!session) return empty(401);
    if (path === "/protected/admin" && session.user.role !== "admin") return empty(403);
    return path === "/api/auth/session" ? empty(204) : Response.json({ authorized: true }, { headers });
  }
  // El navegador nunca elige proveedor, scopes, idToken, alta ni destino.
  const forwarded = new Headers(request.headers);
  forwarded.delete("content-length");
  forwarded.set("content-type", "application/json");
  const destination = `${origin}/protected`;
  const result = await auth.handler(post ? new Request(url, { method: "POST", headers: forwarded,
    body: JSON.stringify(path === start ? { provider: "google", callbackURL: destination } : {}) }) : request);
  if (result.status === 429) return empty(429);
  if (result.status >= 500) return empty(503);
  if (path === start) {
    if (!result.ok) return empty(403);
    const data = await result.json() as { url: string };
    const google = new URL(data.url);
    if (google.origin !== "https://accounts.google.com" || google.pathname !== "/o/oauth2/v2/auth") return empty(403);
    headers.set("Location", google.href);
  } else if (path === callback) {
    if (result.status !== 302 || result.headers.get("Location") !== destination ||
        !result.headers.getSetCookie().some(c => c.startsWith("__Secure-better-auth.session_token="))) return empty(403);
    headers.set("Location", destination);
  } else {
    if (!result.ok || await auth.api.getSession({ headers: request.headers })) return empty(503);
    headers.set("Location", "/login");
    headers.append("Set-Cookie", `${cookieName}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`);
  }
  for (const value of result.headers.getSetCookie()) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if ((url.search && url.pathname !== callback) || url.origin !== env.VALIDATION_ORIGIN ||
        !/^https:\/\/luminarte-projects\.[a-z0-9-]+\.workers\.dev$/.test(url.origin)) return empty();
    if (routes.get(url.pathname) === request.method || (url.pathname === "/login" && ["GET", "POST"].includes(request.method))) {
      try {
        return await authenticate(request, env, url);
      } catch {
        return empty(500);
      }
    }
    if (request.method !== "GET" || !/^\/preview\/ar-(lit|plain)$/.test(url.pathname)) return empty();
    return handle(request, env, context);
  },
} satisfies ExportedHandler<Env>;
