import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth.ts";
import { kinds } from "./assets.ts";
import { limits, maxFiles, multipartBytes } from "../../storage/contracts.ts";

export const uploadStates = ["reserved", "uploading", "verifying", "prepared", "committed",
  "failed", "cancelled", "expired"] as const;

export const mediaUploads = sqliteTable("media_uploads", {
  id: text("id").primaryKey(),
  operationId: text("operation_id").notNull(),
  slot: integer("slot").notNull(),
  userId: text("user_id").notNull().references(() => user.id),
  // La primera escritura crea el proyecto; una reserva no debe crearlo.
  projectId: text("project_id").notNull(),
  mode: text("mode", { enum: ["new", "edit", "copy"] }).notNull(),
  base: text("base").notNull(),
  intent: text("intent").notNull(),
  sourceId: text("source_id"),
  assetId: text("asset_id").notNull(),
  modelAssetId: text("model_asset_id"),
  kind: text("kind", { enum: kinds }).notNull(),
  originalName: text("original_name").notNull(),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  method: text("method", { enum: ["put", "multipart", "copy", "reuse"] }).notNull(),
  pendingKey: text("pending_key"),
  finalKey: text("final_key"),
  multipartId: text("multipart_id"),
  etag: text("etag"),
  status: text("status", { enum: uploadStates }).notNull().default("reserved"),
  version: integer("version").notNull().default(0),
  leaseUntil: integer("lease_until"),
  expiresAt: integer("expires_at").notNull(),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
  error: text("error"),
  result: text("result"),
}, t => [
  uniqueIndex("upload_slot").on(t.operationId, t.slot),
  index("upload_owner").on(t.userId, t.status, t.expiresAt),
  index("upload_sweep").on(t.status, t.expiresAt),
  uniqueIndex("upload_pending").on(t.pendingKey).where(sql`${t.pendingKey} is not null`),
  uniqueIndex("upload_final").on(t.finalKey).where(sql`${t.finalKey} is not null`),
  index("upload_source").on(t.sourceId).where(sql`${t.sourceId} is not null`),
  check("upload_intent", sql`${t.slot} between 0 and ${maxFiles - 1} and ${t.mode} in ('new','edit','copy')
    and json_valid(${t.base}) and length(${t.intent})=64 and ${t.intent} not glob '*[^0-9a-f]*'
    and length(${t.sha256})=64 and ${t.sha256} not glob '*[^0-9a-f]*'
    and length(${t.originalName}) between 1 and 255`.inlineParams()),
  check("upload_format", sql`typeof(${t.sizeBytes})='integer' and ${t.sizeBytes}>0
    and (${t.kind}='usdz')=(${t.modelAssetId} is not null)
    and ((${t.kind}='image' and ${t.mimeType} in ('image/jpeg','image/png','image/webp') and ${t.sizeBytes}<=${limits.image.size}*1048576)
      or (${t.kind}='model' and ${t.mimeType}='model/gltf-binary' and ${t.sizeBytes}<=${limits.model.size}*1048576)
      or (${t.kind}='usdz' and ${t.mimeType}='model/vnd.usdz+zip' and ${t.sizeBytes}<=${limits.usdz.size}*1048576)
      or (${t.kind}='video' and ${t.mimeType}='video/mp4' and ${t.sizeBytes}<=${limits.video.size}*1048576))`.inlineParams()),
  check("upload_transport", sql`(${t.method}='multipart' or ${t.multipartId} is null)
    and (${t.method}='reuse')=(${t.finalKey} is null)
    and (${t.method} in ('copy','reuse'))=(${t.sourceId} is not null)
    and (${t.pendingKey} is null)=(${t.sourceId} is not null)
    and (${t.method} in ('copy','reuse') or ${t.method}=case when ${t.sizeBytes}<${multipartBytes} then 'put' else 'multipart' end)`.inlineParams()),
  check("upload_state", sql`${t.status} in ('reserved','uploading','verifying','prepared','committed','failed','cancelled','expired')
    and ${t.version}>=0 and ${t.expiresAt}>${t.createdAt}
    and (${t.status}='verifying')=(${t.leaseUntil} is not null)
    and (${t.status}='committed')=(${t.result} is not null)
    and (${t.result} is null or json_valid(${t.result}))
    and (${t.status} not in ('prepared','committed') or ${t.method}='reuse' or ${t.etag} is not null)`),
]);

export const mediaGc = sqliteTable("media_gc", {
  storageKey: text("storage_key").primaryKey(),
  assetId: text("asset_id"),
  etag: text("etag").notNull(),
  firstUnreferencedAt: integer("first_unreferenced_at").notNull(),
  nextCheckAt: integer("next_check_at").notNull(),
  state: text("state", { enum: ["quarantined", "deleting"] }).notNull().default("quarantined"),
  version: integer("version").notNull().default(0),
  error: text("error"),
}, t => [
  index("gc_due").on(t.state, t.nextCheckAt),
  check("gc_state", sql`${t.state} in ('quarantined','deleting') and ${t.version}>=0
    and ${t.nextCheckAt}>=${t.firstUnreferencedAt}+604800`),
]);
