import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth-schema.ts";
import { projects } from "./schema.ts";

export const assets = sqliteTable("assets", {
  id: text().primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  originalName: text("original_name").notNull(),
  key: text("storage_key").notNull().unique(),
  publicKey: text("public_key").unique(),
  mime: text().notNull(),
  size: integer("size_bytes").notNull(),
  sha256: text().notNull(),
  position: integer().notNull(),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  uploadedBy: text("uploaded_by").notNull().references(() => user.id),
}, t => [
  uniqueIndex("asset_content").on(t.projectId, t.sha256),
  index("asset_order").on(t.projectId, t.position, t.id),
  check("asset_values", sql`${t.size} > 0 AND ${t.position} >= 0 AND length(${t.sha256}) = 64`),
]);
