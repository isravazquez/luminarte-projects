import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { assets } from "../../db/media-schema";
import { revisions } from "../../db/schema";
import { serve } from "../../media/serve";

export const GET: APIRoute = async ({ request, params }) => {
  const key = params.key!;
  const row = await drizzle(env.DB).select({ file: assets }).from(assets)
    .innerJoin(revisions, eq(revisions.projectId, assets.projectId))
    .where(and(eq(assets.publicKey, key), eq(revisions.state, "published"))).get();
  if (!row) return new Response(null, { status: 404 });
  return serve(request, env.MEDIA_PUBLIC, key, row.file, true);
};
export const HEAD = GET;
export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range",
} });
