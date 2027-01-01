ALTER TABLE `projects` ADD `deleted_at` integer;
--> statement-breakpoint
DROP TRIGGER project_permalink;
--> statement-breakpoint
CREATE TRIGGER project_permalink BEFORE UPDATE OF slug ON projects
WHEN NEW.slug<>OLD.slug AND (OLD.deleted_at IS NOT NULL OR
  EXISTS(SELECT 1 FROM project_events WHERE project_id=OLD.id AND action='published') OR
  EXISTS(SELECT 1 FROM project_revisions WHERE project_id=OLD.id AND published_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT,'permanent slug'); END;
--> statement-breakpoint
DROP TRIGGER revision_transition;
--> statement-breakpoint
-- Una despublicación archivada antigua podía esperar a la restauración para crear borrador.
UPDATE project_revisions AS r SET state='draft',published_at=NULL,published_by=NULL
WHERE state='historical' AND NOT EXISTS (
  SELECT 1 FROM project_revisions d WHERE d.project_id=r.project_id AND d.state<>'historical'
) AND r.id=(SELECT CASE WHEN action='unpublished' THEN revision_id END FROM project_events
  WHERE project_id=r.project_id ORDER BY created_at DESC,id DESC LIMIT 1);
--> statement-breakpoint
CREATE TRIGGER revision_transition BEFORE UPDATE ON project_revisions
WHEN NEW.id<>OLD.id OR NEW.project_id<>OLD.project_id OR NEW.revision_number<>OLD.revision_number
  OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at OR OLD.state='historical'
  OR (OLD.state='published' AND (NEW.state NOT IN ('historical','draft')
    OR NEW.name<>OLD.name OR NEW.description<>OLD.description
    OR (NEW.state='historical' AND (NEW.published_at IS NOT OLD.published_at OR NEW.published_by IS NOT OLD.published_by))
    OR NEW.updated_by<>OLD.updated_by OR NEW.updated_at<>OLD.updated_at OR NEW.edit_version<>OLD.edit_version))
  OR (OLD.state='draft' AND (NEW.state='historical' OR EXISTS (
    SELECT 1 FROM projects WHERE id=OLD.project_id AND archived_at IS NOT NULL)))
BEGIN SELECT RAISE(ABORT,'invalid revision change'); END;
--> statement-breakpoint
DROP TRIGGER revision_keep;
--> statement-breakpoint
CREATE TRIGGER revision_keep BEFORE DELETE ON project_revisions
WHEN OLD.state='published' OR (OLD.state='draft' AND EXISTS (
  SELECT 1 FROM projects WHERE id=OLD.project_id AND archived_at IS NOT NULL AND deleted_at IS NULL))
BEGIN SELECT RAISE(ABORT,'protected revision'); END;
--> statement-breakpoint
DROP TRIGGER media_delete;
--> statement-breakpoint
CREATE TRIGGER media_delete BEFORE DELETE ON revision_assets
WHEN NOT EXISTS (SELECT 1 FROM project_revisions r JOIN projects p ON p.id=r.project_id
  WHERE r.id=OLD.revision_id AND (r.state='historical' OR
    (r.state='draft' AND (p.archived_at IS NULL OR p.deleted_at IS NOT NULL))))
BEGIN SELECT RAISE(ABORT,'protected media'); END;
--> statement-breakpoint
DROP TRIGGER options_delete;
--> statement-breakpoint
CREATE TRIGGER options_delete BEFORE DELETE ON revision_options
WHEN NOT EXISTS (SELECT 1 FROM project_revisions r JOIN projects p ON p.id=r.project_id
  WHERE r.id=OLD.revision_id AND (r.state='historical' OR
    (r.state='draft' AND (p.archived_at IS NULL OR p.deleted_at IS NOT NULL))))
BEGIN SELECT RAISE(ABORT,'protected revision options'); END;
--> statement-breakpoint
-- media_pin cancela la cuarentena si el mismo guardado vuelve a asociar el original.
CREATE TRIGGER media_unlink AFTER DELETE ON revision_assets
WHEN NOT EXISTS (SELECT 1 FROM revision_assets WHERE asset_id=OLD.asset_id)
BEGIN
  INSERT INTO media_gc(storage_key,asset_id,etag,first_unreferenced_at,next_check_at)
    SELECT storage_key,id,sha256,unixepoch(),unixepoch()+604800 FROM assets
    WHERE id=OLD.asset_id AND status='ready' ON CONFLICT(storage_key) DO NOTHING;
END;
--> statement-breakpoint
DROP TRIGGER upload_pin;
--> statement-breakpoint
-- Una reserva protege el original sin cancelar su orden si la carga se abandona.
CREATE TRIGGER upload_pin BEFORE INSERT ON media_uploads
WHEN EXISTS (SELECT 1 FROM media_gc WHERE state='deleting' AND storage_key IN (
  NEW.pending_key,NEW.final_key,(SELECT storage_key FROM assets WHERE id=NEW.source_id)))
BEGIN SELECT RAISE(ABORT,'editorial:conflict'); END;
--> statement-breakpoint
DELETE FROM revision_options WHERE revision_id IN (SELECT id FROM project_revisions WHERE state='historical');
--> statement-breakpoint
DELETE FROM revision_assets WHERE revision_id IN (SELECT id FROM project_revisions WHERE state='historical');
--> statement-breakpoint
UPDATE project_events SET revision_id=NULL WHERE revision_id IN (SELECT id FROM project_revisions WHERE state='historical');
--> statement-breakpoint
DELETE FROM project_revisions WHERE state='historical';
--> statement-breakpoint
INSERT INTO media_gc(storage_key,asset_id,etag,first_unreferenced_at,next_check_at)
SELECT storage_key,id,sha256,unixepoch(),unixepoch()+604800 FROM assets a
WHERE status='ready' AND NOT EXISTS(SELECT 1 FROM revision_assets WHERE asset_id=a.id)
ON CONFLICT(storage_key) DO NOTHING;
