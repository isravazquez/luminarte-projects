import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Buzón de prueba local. Solo el script de pruebas lee el mensaje cifrado.
export const mailbox = sqliteTable("mock_mail", {
  recipient: text().primaryKey(),
  message: text().notNull(),
});

const dates = {
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
};

export const projects = sqliteTable("projects", {
  id: text().primaryKey(),
  slug: text().notNull().unique(),
  ...dates,
}, t => [
  index("projects_recent").on(t.updatedAt, t.id),
  check("slug_format", sql`length(${t.slug}) > 0 AND ${t.slug} NOT GLOB '*[^a-z0-9-]*'`),
]);

export const revisions = sqliteTable("project_revisions", {
  id: text().primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  state: text({ enum: ["draft", "published"] }).notNull(),
  name: text().notNull(),
  description: text().notNull().default(""),
  ...dates,
}, t => [
  uniqueIndex("revision_state").on(t.projectId, t.state),
  check("valid_state", sql`${t.state} IN ('draft','published')`),
]);

export const media = sqliteTable("revision_assets", {
  revisionId: text("revision_id").notNull().references(() => revisions.id, { onDelete: "cascade" }),
  kind: text({ enum: ["model", "image", "video"] }).notNull(),
  position: integer().notNull(),
  key: text("storage_key").notNull(),
}, t => [
  primaryKey({ columns: [t.revisionId, t.kind, t.position] }),
  check("valid_media", sql`${t.kind} IN ('model','image','video') AND ${t.position} >= 0
    AND (${t.kind} <> 'model' OR ${t.position} = 0)`),
]);
