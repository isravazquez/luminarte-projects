import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { panelSession } from "@lib/auth/http";
import { deliver } from "@lib/storage/delivery";

export const ALL: APIRoute = ({ request }) => deliver(request, env, async () => {
  // panelSession exige GET; HEAD recibe exactamente la misma comprobación, sin redirecciones.
  const viewer = await panelSession(new Request(request.url, { headers: request.headers }));
  if (!(viewer instanceof Response)) return 200;
  return viewer.status === 303 ? 401 : viewer.status;
});
export const GET = ALL;
export const HEAD = ALL;
