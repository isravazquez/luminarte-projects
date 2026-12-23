import { handle } from "@astrojs/cloudflare/handler";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { timingSafeEqual } from "node:crypto";
import { options } from "./auth/options";
import * as schema from "./db/auth-schema";

const deny = () => new Response(null, { status: 404 });
const authPaths = new Map([
  ["/api/auth/sign-in/email", "POST"], ["/api/auth/sign-out", "POST"], ["/api/auth/session", "GET"],
]);

async function authenticate(request: Request, env: Env, stats: { statements: number }) {
  const gate = env.STAGING_GATE;
  const secret = env.STAGING_AUTH_SECRET;
  const supplied = request.headers.get("X-Staging-Secret") ?? "";
  if (!gate || !secret || gate.length < 32 || secret.length < 32 || gate === secret ||
      Buffer.byteLength(gate) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(gate), Buffer.from(supplied))) return deny();
  if (request.method === "POST" && (request.headers.get("origin") !== env.STAGING_ORIGIN ||
      request.headers.get("sec-fetch-site") === "cross-site" ||
      !request.headers.get("content-type")?.startsWith("application/json"))) return deny();

  const db = drizzle(env.DB, { logger: { logQuery() { stats.statements++; } } });
  const auth = betterAuth({
    ...options, secret, baseURL: env.STAGING_ORIGIN, trustedOrigins: [env.STAGING_ORIGIN],
    database: drizzleAdapter(db, { provider: "sqlite", schema, transaction: false }),
    logger: { disabled: true },
  });
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (request.method === "GET") {
    const session = await auth.api.getSession({ headers: request.headers });
    return new Response(null, { status: session ? 204 : 401, headers });
  }
  const result = await auth.handler(request);
  for (const cookie of result.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: result.status, headers });
}

export default {
  async fetch(request, env, context) {
    const url = new URL(request.url);
    if (!/^https:\/\/luminarte-projects-staging\.[a-z0-9-]+\.workers\.dev$/.test(env.STAGING_ORIGIN) ||
        url.origin !== env.STAGING_ORIGIN || url.search) return deny();
    const path = url.pathname;
    const auth = authPaths.get(path) === request.method;
    const ssr = /^\/preview\/ar-(lit|plain)$/.test(path) && request.method === "GET";
    const media = /^\/media\/published-[a-f0-9-]{36}\.(glb|mp4)$/.test(path) &&
      ["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (!auth && !ssr && !media) return deny();
    const stats = { statements: 0 };
    let result: Response;
    try {
      result = auth ? await authenticate(request, env, stats) : await handle(request, env, context);
    } catch {
      result = new Response(null, { status: 500 });
    }
    console.log(JSON.stringify({ operation: auth ? path : ssr ? "ssr" : `media.${request.method}`,
      status: result.status, authStatements: stats.statements }));
    return result;
  },
} satisfies ExportedHandler<Env>;
