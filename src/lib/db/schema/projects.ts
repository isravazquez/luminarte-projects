import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "./auth.ts";

// Fechas editoriales en segundos UTC. La identidad conserva los milisegundos de Better Auth.
const authorship = () => ({
  createdBy: text("created_by").notNull().references(() => user.id),
  updatedBy: text("updated_by").notNull().references(() => user.id),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  lockVersion: integer("lock_version").notNull().default(0),
  archivedAt: integer("archived_at"),
  deletedAt: integer("deleted_at"),
  ...authorship(),
}, t => [
  check("slug_format", sql`length(${t.slug}) between 3 and 120
    and ${t.slug} not glob '*[^a-z0-9-]*' and ${t.slug} not like '-%' and ${t.slug} not like '%-'`),
  check("project_version", sql`typeof(${t.lockVersion}) = 'integer' and ${t.lockVersion} >= 0`),
  index("projects_recent").on(t.updatedAt, t.id).where(sql`${t.archivedAt} is null`),
  index("projects_archived").on(t.archivedAt, t.id).where(sql`${t.archivedAt} is not null`),
]);

export const revisions = sqliteTable("project_revisions", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  revisionNumber: integer("revision_number").notNull(),
  state: text("state", { enum: ["draft", "published", "historical"] }).notNull().default("draft"),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  editVersion: integer("edit_version").notNull().default(0),
  publishedBy: text("published_by").references(() => user.id),
  publishedAt: integer("published_at"),
  ...authorship(),
}, t => [
  uniqueIndex("revision_owner").on(t.id, t.projectId),
  uniqueIndex("revision_number").on(t.projectId, t.revisionNumber),
  uniqueIndex("revision_draft").on(t.projectId).where(sql`${t.state} = 'draft'`),
  uniqueIndex("revision_published").on(t.projectId).where(sql`${t.state} = 'published'`),
  check("revision_versions", sql`typeof(${t.revisionNumber}) = 'integer' and ${t.revisionNumber} > 0
    and typeof(${t.editVersion}) = 'integer' and ${t.editVersion} >= 0`),
  check("revision_publication", sql`
    (${t.state} = 'draft' and ${t.publishedAt} is null and ${t.publishedBy} is null)
    or (${t.state} in ('published','historical') and ${t.publishedAt} is not null
      and ${t.publishedBy} is not null and length(trim(${t.name})) > 0)`),
]);

export const events = sqliteTable("project_events", {
  id: integer("id").primaryKey(),
  projectId: text("project_id").notNull().references(() => projects.id),
  revisionId: text("revision_id"),
  userId: text("user_id").notNull().references(() => user.id),
  action: text("action", { enum: [
    "project_created", "draft_created", "draft_discarded", "published",
    "unpublished", "revision_restored", "archived", "unarchived",
  ] }).notNull(),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
}, t => [
  foreignKey({ columns: [t.revisionId, t.projectId], foreignColumns: [revisions.id, revisions.projectId] }),
  index("events_recent").on(t.projectId, t.createdAt, t.id),
  check("event_action", sql`${t.action} in ('project_created','draft_created','draft_discarded',
    'published','unpublished','revision_restored','archived','unarchived')`),
]);
