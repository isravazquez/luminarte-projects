import { sql } from "drizzle-orm";
import { check, foreignKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { revisions } from "./projects.ts";
import { revisionAssets } from "./assets.ts";

// Ausencia de fila: texto plano, primera imagen y Bloom automático.
export const revisionOptions = sqliteTable("revision_options", {
  revisionId: text("revision_id").primaryKey().references(() => revisions.id),
  richText: text("rich_text").notNull(),
  coverId: text("cover_id"),
  bloom: text("bloom", { enum: ["auto", "on", "off"] }).notNull().default("auto"),
}, t => [
  foreignKey({
    columns: [t.revisionId, t.coverId],
    foreignColumns: [revisionAssets.revisionId, revisionAssets.assetId],
  }),
  check("revision_format", sql`json_valid(${t.richText}) and
    json_extract(${t.richText},'$.version') is 1 and json_type(${t.richText},'$.lines') is 'array'
    and length(${t.richText}) <= 131072`),
  check("revision_bloom", sql`${t.bloom} in ('auto','on','off')`),
]);
