import type { APIRoute } from "astro";
import { current, privateHeaders as headers } from "../../../auth/server";

export const GET: APIRoute = async ({ request, params }) => {
  const user = await current(request);
  if (!user) return new Response(null, { status: 401, headers });
  const scope = params.scope;
  if (scope === "session") return Response.json(user, { headers });
  if (scope !== "admin" && scope !== "owner") return new Response(null, { status: 404, headers });
  const allowed = user.role === "owner" || (scope === "admin" && user.role === "admin");
  return Response.json({ allowed }, { status: allowed ? 200 : 403, headers });
};
