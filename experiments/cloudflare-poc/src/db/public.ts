import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { media, projects, revisions } from "./schema.ts";

// Una sola lectura para no mezclar revisiones si cambia la publicación.
export function publicQuery(binding: D1Database, slug: string) {
  return drizzle(binding).select({
    name: revisions.name, description: revisions.description,
    kind: media.kind, key: media.key,
  }).from(projects)
    .innerJoin(revisions, eq(revisions.projectId, projects.id))
    .leftJoin(media, eq(media.revisionId, revisions.id))
    .where(and(eq(projects.slug, slug), eq(revisions.state, "published")))
    .orderBy(media.kind, media.position);
}

export async function published(binding: D1Database, slug: string) {
  const rows = await publicQuery(binding, slug);
  if (!rows.length) return null;
  const keys = (kind: typeof media.$inferSelect.kind) =>
    rows.flatMap(row => row.kind === kind && row.key ? [row.key] : []);
  return {
    name: rows[0].name, description: rows[0].description,
    model: keys("model")[0], images: keys("image"), videos: keys("video"),
  };
}
