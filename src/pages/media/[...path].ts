import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deliver } from "@lib/storage/delivery";

export const ALL: APIRoute = ({ request }) => deliver(request, env, async () => {
  // Solo el medio privado con una posible sesión necesita cargar Better Auth.
  if (!request.headers.get("cookie")) return 401;
  const { panelSession } = await import("@lib/auth/http");
  // panelSession exige GET; HEAD recibe exactamente la misma comprobación, sin redirecciones.
  const viewer = await panelSession(new Request(request.url, { headers: request.headers }));
  if (!(viewer instanceof Response)) return 200;
  return viewer.status === 303 ? 401 : viewer.status;
});
export const GET = ALL;
export const HEAD = ALL;
