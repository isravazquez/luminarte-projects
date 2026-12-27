import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { richText } from "./format";
import { publicMediaUrl } from "../content/d1";
import type { Draft, Kind } from "../../components/admin/editor/preview";
import type { Version } from "./document";

export type EditorData = {
  id: string; userId: string; expiresAt: number; base: Version | null;
  permanent: string | null; slug?: string; published: boolean; work: Draft;
  admin?: boolean; liveId?: string;
};

type Row = {
  slug: string; lockVersion: number; liveId: string | null; permanent: number;
  revisionId: string | null; editVersion: number; name: string | null; description: string | null;
  rich: string | null; cover: string | null; bloom: "auto" | "on" | "off" | null;
  assetId: string | null; kind: Kind; filename: string; key: string | null; altText: string | null;
};

export async function readEditor(db: D1Database, id: string, origin: string,
  { userId, expiresAt, role }: Pick<EditorData, "userId" | "expiresAt"> & { role: string }): Promise<EditorData | null> {
  const admin = role === "admin";
  if (id === "new") return {
    id: crypto.randomUUID(), userId, expiresAt, admin, base: null, permanent: null, published: false,
    work: { name: "", description: [], media: [], bloom: true },
  };
  // Una instantánea. No materializar el borrador hasta recibir el guardado.
  const rows = await drizzle(db).all<Row>(sql`
    SELECT p.slug,p.lock_version AS lockVersion,live.id AS liveId,
      EXISTS(SELECT 1 FROM project_revisions h WHERE h.project_id=p.id AND h.published_at IS NOT NULL) AS permanent,
      d.id AS revisionId,d.edit_version AS editVersion,coalesce(d.name,live.name) AS name,
      coalesce(d.description,live.description) AS description,
      o.rich_text AS rich,o.cover_id AS cover,o.bloom,m.asset_id AS assetId,m.kind,
      a.original_name AS filename,a.public_key AS key,m.alt_text AS altText
    FROM projects p
    LEFT JOIN project_revisions d ON d.project_id=p.id AND d.state='draft'
    LEFT JOIN project_revisions live ON live.project_id=p.id AND live.state='published'
    LEFT JOIN revision_options o ON o.revision_id=coalesce(d.id,live.id)
    LEFT JOIN revision_assets m ON m.revision_id=coalesce(d.id,live.id)
    LEFT JOIN assets a ON a.id=m.asset_id AND a.status='ready'
    WHERE p.id=${id} AND p.archived_at IS NULL
    ORDER BY CASE m.kind WHEN 'model' THEN 0 WHEN 'image' THEN 1 ELSE 2 END,m.position`);
  const row = rows[0];
  if (!row) return null;
  const description = row.rich ? richText.parse(JSON.parse(row.rich)).lines :
    row.description?.split("\n").map(text => ({ bullet: false, runs: [{ text, bold: false, italic: false }] })) ?? [];
  return {
    id, userId, expiresAt, slug: row.slug, permanent: row.permanent ? row.slug : null, published: !!row.liveId,
    admin, liveId: admin && row.liveId ? row.liveId : undefined,
    base: { lockVersion: row.lockVersion, draft: row.revisionId
      ? { revisionId: row.revisionId, editVersion: row.editVersion } : null },
    work: {
      name: row.name ?? "", description, bloom: row.bloom !== "off", cover: row.cover ?? undefined,
      automaticBloom: !row.bloom || row.bloom === "auto",
      media: rows.flatMap(item => item.assetId ? [{
        id: item.assetId, name: item.filename, kind: item.kind, altText: item.altText,
        url: (item.key && publicMediaUrl(origin, item.key)) || "",
      }] : []),
    },
  };
}
