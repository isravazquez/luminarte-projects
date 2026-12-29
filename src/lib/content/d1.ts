import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { assets, revisionAssets } from "../db/schema/assets.ts";
import { projects, revisions } from "../db/schema/projects.ts";
import { revisionOptions } from "../db/schema/options.ts";
import { richText } from "../admin/format.ts";
import { plainText } from "../admin/document.ts";
import { mediaPath } from "../storage/delivery.ts";
import type { Proposal } from "./types";

// El archivo es editorial. Solo el estado de la revisión determina su visibilidad.
export function publishedQuery(db: D1Database, slug: string) {
  return drizzle(db).select({
    slug: projects.slug,
    name: revisions.name,
    description: revisions.description,
    rich: revisionOptions.richText,
    bloom: revisionOptions.bloom,
    cover: sql<number>`${revisionOptions.coverId} = ${revisionAssets.assetId}`,
    kind: assets.kind,
    assetId: assets.id,
    mime: assets.mimeType,
  }).from(projects)
    .innerJoin(revisions, and(eq(revisions.projectId, projects.id), sql`${revisions.state} = 'published'`))
    .leftJoin(revisionOptions, eq(revisionOptions.revisionId, revisions.id))
    .leftJoin(revisionAssets, eq(revisionAssets.revisionId, revisions.id))
    .leftJoin(assets, and(eq(assets.id, revisionAssets.assetId), eq(assets.status, "ready")))
    .where(eq(projects.slug, slug))
    .orderBy(revisionAssets.kind, revisionAssets.position);
}

export async function readPublishedProposal(db: D1Database, slug: string, origin: string): Promise<Proposal | null> {
  const rows = await publishedQuery(db, slug).all();
  if (!rows.length) return null;
  const { name, description, rich, bloom } = rows[0];
  const images: string[] = [], videos: string[] = [];
  let model: string | null = null;
  const options: Pick<Proposal, "lines" | "bloom" | "cover" | "usdz"> = {};
  if (rich) {
    try {
      const parsed = richText.safeParse(JSON.parse(rich));
      if (parsed.success && plainText(parsed.data.lines) === description) options.lines = parsed.data.lines;
    } catch { /* Conservar la proyección plana si el formato no es legible. */ }
  }
  if (bloom) options.bloom = bloom;
  for (const { kind, assetId, mime, cover } of rows) {
    const path = assetId && mime && mediaPath("live", slug, assetId, mime);
    if (!path) continue;
    const url = new URL(path, origin).href;
    if (kind === "model") model = url;
    if (kind === "usdz" && model) options.usdz = url;
    if (kind === "image") images.push(url);
    if (kind === "image" && cover) options.cover = url;
    if (kind === "video") videos.push(url);
  }
  return { slug: rows[0].slug, name, description, model, images, videos, ...options };
}
