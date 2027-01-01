import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth.ts";
import { projects, revisions } from "./projects.ts";
import { limits } from "../../storage/contracts.ts";

export const kinds = ["model", "image", "video", "usdz"] as const;

export const assets = sqliteTable("assets", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  kind: text("kind", { enum: kinds }).notNull(),
  storageKey: text("storage_key").notNull().unique(),
  publicKey: text("public_key").unique(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256"),
  status: text("status", { enum: ["pending", "ready", "failed"] }).notNull().default("pending"),
  uploadedBy: text("uploaded_by").notNull().references(() => user.id),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
}, t => [
  uniqueIndex("asset_owner_kind").on(t.id, t.projectId, t.kind),
  uniqueIndex("asset_content").on(t.projectId, t.sha256).where(sql`${t.status} = 'ready'`),
  index("assets_recent").on(t.projectId, t.createdAt, t.id),
  check("asset_format", sql`typeof(${t.sizeBytes}) = 'integer' and ${t.sizeBytes} > 0 and (
    (${t.kind} = 'model' and ${t.mimeType} = 'model/gltf-binary' and ${t.sizeBytes} <= ${limits.model.size}*1048576)
    or (${t.kind} = 'usdz' and ${t.mimeType} = 'model/vnd.usdz+zip' and ${t.sizeBytes} <= ${limits.usdz.size}*1048576)
    or (${t.kind} = 'image' and ${t.mimeType} in ('image/jpeg','image/png','image/webp') and ${t.sizeBytes} <= ${limits.image.size}*1048576)
    or (${t.kind} = 'video' and ${t.mimeType} = 'video/mp4' and ${t.sizeBytes} <= ${limits.video.size}*1048576))`.inlineParams()),
  check("asset_status", sql`${t.status} in ('pending','ready','failed')
    and (${t.status} <> 'ready' or ${t.sha256} is not null)
    and (${t.status} = 'ready' or ${t.publicKey} is null)`),
  check("asset_digest", sql`${t.sha256} is null or (length(${t.sha256}) = 64 and ${t.sha256} not glob '*[^0-9a-f]*')`),
]);

export const revisionAssets = sqliteTable("revision_assets", {
  revisionId: text("revision_id").notNull(),
  projectId: text("project_id").notNull(),
  assetId: text("asset_id").notNull(),
  kind: text("kind", { enum: kinds }).notNull(),
  position: integer("position").notNull(),
  altText: text("alt_text"),
  modelAssetId: text("model_asset_id"),
}, t => [
  primaryKey({ columns: [t.revisionId, t.assetId] }),
  foreignKey({ columns: [t.revisionId, t.projectId], foreignColumns: [revisions.id, revisions.projectId] }),
  foreignKey({
    columns: [t.assetId, t.projectId, t.kind],
    foreignColumns: [assets.id, assets.projectId, assets.kind],
  }),
  uniqueIndex("revision_order").on(t.revisionId, t.kind, t.position),
  index("asset_references").on(t.assetId, t.revisionId),
  foreignKey({ columns: [t.revisionId, t.modelAssetId], foreignColumns: [t.revisionId, t.assetId] }),
  check("media_pair", sql`(${t.kind} = 'usdz') = (${t.modelAssetId} is not null)
    and (${t.modelAssetId} is null or ${t.modelAssetId} <> ${t.assetId})`),
  check("media_position", sql`typeof(${t.position}) = 'integer' and ${t.position} >= 0
    and (${t.kind} not in ('model','usdz') or ${t.position} = 0)`),
]);
