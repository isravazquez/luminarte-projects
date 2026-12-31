import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createHmac, timingSafeEqual } from "node:crypto";
import { editProject, EditorialError } from "../db/editorial";
import { authorizedSession, createAuth } from "./options";
import { editorialCommand, manageUser, userCommand } from "./commands";
import { mediaCommand, type MediaBindings } from "../storage/http";
import { reconcile } from "../storage/maintenance";

// Opcionales para que las propuestas públicas funcionen sin configurar identidad.
type Bindings = MediaBindings & {
  AUTH_ORIGIN?: string;
  AUTH_GATE?: string;
  BETTER_AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};

const callback = "/api/auth/callback/google";
const start = "/api/auth/sign-in/social";
const logout = "/api/auth/sign-out";
const session = "/api/auth/session";
const routes = new Map([
  [start, "POST"], [logout, "POST"], [callback, "GET"], [session, "GET"],
  ["/api/users", "POST"], ["/api/editorial", "POST"],
  ["/api/media/uploads", "POST"], ["/api/media/maintenance", "POST"],
]);
const privateHeaders = {
  "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
};
const empty = (status = 404) => new Response(null, { status, headers: privateHeaders });
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: privateHeaders });
const equal = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function panelHeaders(headers: Headers, mediaOrigin?: string) {
  const nonce = crypto.randomUUID();
  for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
  // Los formularios POST requieren Origin; no enviar referencias a terceros.
  headers.set("Referrer-Policy", "same-origin");
  const media = mediaOrigin ? new URL(mediaOrigin).origin : "";
  headers.set("Content-Security-Policy", `${privateHeaders["Content-Security-Policy"]}; ` +
    `script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: ${media}`);
  return nonce;
}

function configuration(url: URL, bindings: Bindings & { DB: D1Database }) {
  const { AUTH_ORIGIN: origin, AUTH_GATE: gate, BETTER_AUTH_SECRET: secret,
    GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = bindings;
  if (url.protocol !== "https:" || url.origin !== origin || !gate || !secret || gate === secret ||
      gate.length < 32 || secret.length < 32 || !clientId || !clientSecret) return null;
  return { origin, gate, secret, clientId, clientSecret };
}

export async function panelSession(request: Request) {
  const config = configuration(new URL(request.url), env);
  if (!config || request.method !== "GET") return empty();
  try {
    const { origin, secret, clientId, clientSecret } = config;
    const auth = createAuth(env.DB, origin, secret, { clientId, clientSecret });
    const actor = await authorizedSession(auth, env.DB, request.headers);
    if (!actor) return new Response(null, { status: 303, headers: { ...privateHeaders, Location: "/login" } });
    return { userId: actor.userId, name: actor.name, role: actor.role, expiresAt: actor.expiresAt };
  } catch { return empty(503); }
}

async function handle(request: Request, bindings: Bindings & { DB: D1Database }) {
  const { DB } = bindings;
  const url = new URL(request.url);
  const config = configuration(url, bindings);
  if (!config) return empty();
  const { origin, gate, secret, clientId, clientSecret } = config;
  const path = url.pathname;
  const post = request.method === "POST";
  if ((url.search && path !== callback) || (path === "/login" ? !post && request.method !== "GET" :
        routes.get(path) !== request.method)) return empty();

  const command = path === "/api/users" || path === "/api/editorial" || path === "/api/media/uploads" ||
    path === "/api/media/maintenance";
  if (post && (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0] !==
        (command ? "application/json" : "application/x-www-form-urlencoded"))) {
    return empty(403);
  }
  if (post && Number(request.headers.get("content-length") ?? (request.body ? Infinity : 0)) >
    (command ? 131072 : 256)) return empty(413);

  const headers = new Headers(privateHeaders);
  // Puerta temporal de E1 para el flujo de acceso. No sustituye la sesión ni concede permisos.
  const now = Math.floor(Date.now() / 1000);
  const sign = (expires: string) => createHmac("sha256", gate).update(`validation:${origin}:${expires}`).digest("hex");
  if (path === "/login" && post) {
    const input = new URLSearchParams(await request.text());
    if (!equal(input.get("gate") ?? "", gate)) return empty();
    const expires = String(now + 900);
    headers.set("Set-Cookie", `__Host-validation=${expires}.${sign(expires)}; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=Lax`);
    headers.set("Location", "/login");
    return new Response(null, { status: 303, headers });
  }
  if (path === "/login" || path === start || path === callback) {
    const ticket = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-validation=(\d{10})\.([a-f0-9]{64})(?:;|$)/);
    if (!ticket || +ticket[1] <= now || +ticket[1] > now + 900 || !equal(sign(ticket[1]), ticket[2])) {
      return path === "/login" ? "gate" as const : empty();
    }
    if (path === "/login") return "google" as const;
  }
  if (path === callback) {
    const q = url.searchParams;
    const allowed = ["state", "code", "error", "error_description", "scope", "authuser", "prompt", "hd", "iss"];
    if (!q.get("state") || !!q.get("code") === !!q.get("error") ||
        (q.has("iss") && q.get("iss") !== "https://accounts.google.com") ||
        [...q.keys()].some(k => !allowed.includes(k) || q.getAll(k).length !== 1)) return empty(400);
  }
  const auth = createAuth(DB, origin, secret, { clientId, clientSecret });
  if (command || path === session) {
    const actor = await authorizedSession(auth, DB, request.headers);
    if (!actor) return empty(401);
    if (path === session) return json({ id: actor.userId, role: actor.role, expiresAt: actor.expiresAt });
    const body: unknown = await request.json().catch(() => null);
    if (path === "/api/media/maintenance") {
      if (actor.role !== "admin" || request.headers.get("x-editor-user") !== actor.userId) return empty(403);
      if (!bindings.MEDIA_BUCKET) return empty(503);
      if (!body || typeof body !== "object" || !("action" in body) || Object.keys(body).length !== 1 ||
          (body.action !== "simulate" && body.action !== "apply-batch")) return empty(400);
      const { cursor: _cursor, events, ...report } = await reconcile(DB, bindings.MEDIA_BUCKET,
        { apply: body.action === "apply-batch" });
      if (events.some(e => e.code === "busy")) return empty(409);
      if (events.some(e => e.code === "interrupted")) return empty(503);
      return json({ ...report, candidates: events.filter(e => e.code === "would-delete").length,
        issues: events.filter(e => !["would-delete", "would-confirm", "quarantine", "purge",
          "deleted", "confirmed", "abort"].includes(e.code)).length });
    }
    if (path === "/api/media/uploads") {
      if (request.headers.get("x-editor-user") !== actor.userId) return empty(403);
      const reply = await mediaCommand(DB, actor, bindings, body);
      return reply.status === 200 || reply.status === 422 ? json(reply.data, reply.status) : empty(reply.status);
    }
    if (path === "/api/users") {
      if (actor.role !== "admin") return empty(403);
      const parsed = userCommand.safeParse(body);
      if (!parsed.success) return empty(400);
      return json(await manageUser(DB, actor, parsed.data));
    }
    const parsed = editorialCommand.safeParse(body);
    if (!parsed.success) return empty(400);
    if (["write", "publish"].includes(parsed.data.action) &&
        request.headers.get("x-editor-user") !== actor.userId) return empty(403);
    return json(await editProject(DB, actor, parsed.data));
  }

  // El navegador no elige proveedor, alcance, alta ni destino.
  if (post && await request.text() !== "") return empty(400);
  const forwarded = new Headers(request.headers);
  forwarded.delete("content-length");
  forwarded.set("content-type", "application/json");
  const destination = origin + "/admin/projects";
  const result = await auth.handler(post ? new Request(url, { method: "POST", headers: forwarded,
    body: JSON.stringify(path === start ? { provider: "google", callbackURL: destination } : {}) }) : request);
  if (result.status === 429) return empty(429);
  if (result.status >= 500) return empty(503);
  if (path === start) {
    if (!result.ok) return empty(403);
    const google = new URL((await result.json() as { url: string }).url);
    if (google.origin !== "https://accounts.google.com" || google.pathname !== "/o/oauth2/v2/auth") return empty(403);
    headers.set("Location", google.href);
  } else if (path === callback) {
    if (result.status !== 302 || result.headers.get("Location") !== destination ||
        !result.headers.getSetCookie().some(c => c.startsWith("__Secure-better-auth.session_token="))) return empty(403);
    headers.set("Location", destination);
  } else {
    if (!result.ok || await auth.api.getSession({ headers: request.headers })) return empty(503);
    headers.set("Location", "/login");
    headers.append("Set-Cookie", "__Host-validation=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax");
  }
  for (const value of result.headers.getSetCookie()) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

export async function privateRequest(request: Request) {
  try {
    return await handle(request, env);
  } catch (error) {
    if (error instanceof EditorialError) {
      return json({ code: error.code, message: error.message },
        error.code === "access" ? 403 : error.code === "unknown" ? 503 : 409);
    }
    const detail = String(error);
    if (detail.includes("editorial:access")) return empty(403);
    if (detail.includes("identity:last_admin")) return json({ code: "last_admin" }, 409);
    if (detail.includes("identity:self")) return json({ code: "self" }, 409);
    if (detail.includes("UNIQUE constraint failed: user.email")) return json({ code: "duplicate" }, 409);
    if (detail.includes("editorial:conflict")) return empty(409);
    return empty(503);
  }
}

export const privateRoute: APIRoute = async ({ request }) => {
  const result = await privateRequest(request);
  return result instanceof Response ? result : empty();
};
