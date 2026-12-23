import { handle } from "@astrojs/cloudflare/handler";
import { timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { options } from "./auth/options";
import * as schema from "./db/auth-schema";

const routes = new Map([
  ["/api/auth/sign-in/email", "POST"], ["/api/auth/sign-out", "POST"],
  ["/api/auth/session", "GET"], ["/protected", "GET"],
]);
const deny = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

async function authenticate(request: Request, env: Env, path: string) {
  const gate = env.VALIDATION_GATE;
  const secret = env.VALIDATION_AUTH_SECRET;
  const supplied = request.headers.get("X-Validation-Secret") ?? "";
  if (!gate || !secret || gate.length < 32 || secret.length < 32 || gate === secret ||
      Buffer.byteLength(gate) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(gate), Buffer.from(supplied))) return deny();
  if (request.method === "POST" && (request.headers.get("origin") !== env.VALIDATION_ORIGIN ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")) return deny();

  const db = drizzle(env.DB);
  const users = await db.select({ id: schema.user.id, role: schema.user.role, verified: schema.user.emailVerified })
    .from(schema.user).limit(2);
  if (users.length !== 1 || users[0].role !== "employee" || !users[0].verified ||
      users[0].id.startsWith("synthetic-")) return deny();
  const auth = betterAuth({
    ...options, secret, baseURL: env.VALIDATION_ORIGIN, trustedOrigins: [env.VALIDATION_ORIGIN],
    database: drizzleAdapter(db, { provider: "sqlite", schema, transaction: false }),
    logger: { disabled: true },
  });
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (request.method === "GET") {
    const session = await auth.api.getSession({ headers: request.headers });
    if (session?.user.id !== users[0].id) return new Response(null, { status: 401, headers });
    return path === "/protected" ? Response.json({ authorized: true }, { headers })
      : new Response(null, { status: 204, headers });
  }
  const result = await auth.handler(request);
  for (const cookie of result.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: result.status, headers });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (url.search || url.origin !== env.VALIDATION_ORIGIN ||
        !/^https:\/\/luminarte-projects\.[a-z0-9-]+\.workers\.dev$/.test(url.origin)) return deny();
    if (routes.get(url.pathname) === request.method) {
      try {
        return await authenticate(request, env, url.pathname);
      } catch {
        return new Response(null, { status: 500, headers: { "Cache-Control": "no-store" } });
      }
    }
    if (request.method !== "GET" || !/^\/preview\/ar-(lit|plain)$/.test(url.pathname)) return deny();
    return handle(request, env, context);
  },
} satisfies ExportedHandler<Env>;
