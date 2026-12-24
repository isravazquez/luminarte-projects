import { env } from "cloudflare:workers";
import { authorizedSession, createAuth } from "./options";
import { authQueries } from "./queries";

export const origin = "https://127.0.0.1:8788";
export const privateHeaders = { "Cache-Control": "private, no-store" };

// El laboratorio multimedia solo consume sesiones locales. OAuth se ensaya en validation/worker.ts.
export function auth() {
  if (!env.BETTER_AUTH_SECRET) throw new Error("Ejecuta npm run auth:setup");
  return createAuth(env.DB, origin, env.BETTER_AUTH_SECRET, undefined, () => {
    const stats = authQueries.getStore();
    if (stats) stats.count++;
  });
}

export async function current(request: Request) {
  const session = await authorizedSession(auth(), env.DB, request.headers);
  if (!session) return null;
  const { id, name, role } = session.user;
  return { id, name, role };
}
