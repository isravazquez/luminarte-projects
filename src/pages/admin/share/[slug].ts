import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { panelHeaders, panelSession } from "@lib/auth/http";

// La tarjeta o pestaña puede llevar abierta desde antes de una republicación.
export const GET: APIRoute = async ({ params, request }) => {
  const viewer = await panelSession(request);
  if (viewer instanceof Response) return viewer;
  const headers = new Headers();
  panelHeaders(headers);
  const { slug } = params;
  if (!slug || !/^[a-z0-9-]{3,120}$/.test(slug)) return new Response(null, { status: 404, headers });
  try {
    const live = await env.DB.prepare(`SELECT r.name FROM projects p
      JOIN project_revisions r ON r.project_id=p.id AND r.state='published'
      WHERE p.slug=? AND (p.archived_at IS NULL OR ?='admin')`).bind(slug, viewer.role).first();
    return live ? Response.json(live, { headers }) : new Response(null, { status: 404, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
};
