import type { APIRoute } from "astro";
import { auth, origin, privateHeaders } from "../../../auth/server";

const actions = new Set(["sign-in/email", "sign-out", "request-password-reset", "reset-password"]);

export const POST: APIRoute = async ({ request, params }) => {
  const action = params.action ?? "";
  if (!actions.has(action) || new URL(request.url).pathname !== `/api/auth/${action}`) {
    return new Response(null, { status: 404 });
  }
  if (request.headers.get("origin") !== origin || request.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  const result = await auth().handler(request);
  const headers = new Headers(privateHeaders);
  for (const cookie of result.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
  const retry = result.headers.get("retry-after");
  if (retry) headers.set("Retry-After", retry);
  // La interfaz solo necesita el estado y las cookies, nunca tokens en JSON.
  return Response.json({ ok: result.ok }, { status: result.status, headers });
};
