CREATE TABLE `revision_options` (
	`revision_id` text PRIMARY KEY NOT NULL,
	`rich_text` text NOT NULL,
	`cover_id` text,
	`bloom` text DEFAULT 'auto' NOT NULL,
	FOREIGN KEY (`revision_id`) REFERENCES `project_revisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revision_id`,`cover_id`) REFERENCES `revision_assets`(`revision_id`,`asset_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "revision_format" CHECK(json_valid("revision_options"."rich_text") and
    json_extract("revision_options"."rich_text",'$.version') is 1 and json_type("revision_options"."rich_text",'$.lines') is 'array'
    and length("revision_options"."rich_text") <= 131072),
	CONSTRAINT "revision_bloom" CHECK("revision_options"."bloom" in ('auto','on','off'))
);
--> statement-breakpoint
-- Las opciones se sustituyen con DELETE + INSERT dentro del lote de guardado.
CREATE TRIGGER options_insert BEFORE INSERT ON revision_options
WHEN NOT EXISTS (
  SELECT 1 FROM project_revisions r JOIN projects p ON p.id=r.project_id
  WHERE r.id=NEW.revision_id AND r.state='draft' AND p.archived_at IS NULL
) OR (NEW.cover_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM revision_assets WHERE revision_id=NEW.revision_id AND asset_id=NEW.cover_id AND kind='image'
))
BEGIN
  SELECT RAISE(ABORT, 'invalid revision options');
END;
--> statement-breakpoint
CREATE TRIGGER options_update BEFORE UPDATE ON revision_options
BEGIN
  SELECT RAISE(ABORT, 'replace revision options');
END;
--> statement-breakpoint
CREATE TRIGGER options_delete BEFORE DELETE ON revision_options
WHEN NOT EXISTS (
  SELECT 1 FROM project_revisions r JOIN projects p ON p.id=r.project_id
  WHERE r.id=OLD.revision_id AND r.state='draft' AND p.archived_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'protected revision options');
END;
