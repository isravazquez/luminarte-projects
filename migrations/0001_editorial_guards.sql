-- Reglas entre filas y transiciones que no expresa un CHECK de SQLite.
CREATE TRIGGER project_identity BEFORE UPDATE OF id, created_at, created_by ON projects
WHEN NEW.id <> OLD.id OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'permanent project identity');
END;
--> statement-breakpoint
CREATE TRIGGER project_permalink BEFORE UPDATE OF slug ON projects
WHEN NEW.slug <> OLD.slug AND EXISTS (
  SELECT 1 FROM project_revisions WHERE project_id = OLD.id AND published_at IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'permanent slug');
END;
--> statement-breakpoint
CREATE TRIGGER revision_start BEFORE INSERT ON project_revisions
WHEN NEW.state <> 'draft' OR EXISTS (
  SELECT 1 FROM projects WHERE id = NEW.project_id AND archived_at IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'expected draft in active project');
END;
--> statement-breakpoint
-- Una publicación solo admite pasar a histórica, incluso al despublicar un archivado.
CREATE TRIGGER revision_transition BEFORE UPDATE ON project_revisions
WHEN NEW.id <> OLD.id OR NEW.project_id <> OLD.project_id
  OR NEW.revision_number <> OLD.revision_number OR NEW.created_by <> OLD.created_by
  OR NEW.created_at <> OLD.created_at OR OLD.state = 'historical'
  OR (OLD.state = 'published' AND (
    NEW.state <> 'historical' OR NEW.name <> OLD.name OR NEW.description <> OLD.description
    OR NEW.published_at IS NOT OLD.published_at OR NEW.published_by IS NOT OLD.published_by
    OR NEW.updated_by <> OLD.updated_by OR NEW.updated_at <> OLD.updated_at
    OR NEW.edit_version <> OLD.edit_version
  ))
  OR (OLD.state = 'draft' AND (NEW.state = 'historical' OR EXISTS (
    SELECT 1 FROM projects WHERE id = OLD.project_id AND archived_at IS NOT NULL
  )))
BEGIN
  SELECT RAISE(ABORT, 'invalid revision change');
END;
--> statement-breakpoint
CREATE TRIGGER revision_keep BEFORE DELETE ON project_revisions
WHEN OLD.state <> 'draft' OR EXISTS (
  SELECT 1 FROM projects WHERE id = OLD.project_id AND archived_at IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'protected revision');
END;
--> statement-breakpoint
CREATE TRIGGER asset_keep_content BEFORE UPDATE ON assets
WHEN OLD.status = 'ready' AND (
  NEW.status <> 'ready' OR NEW.id <> OLD.id OR NEW.project_id <> OLD.project_id
  OR NEW.kind <> OLD.kind OR NEW.storage_key <> OLD.storage_key
  OR NEW.mime_type <> OLD.mime_type OR NEW.size_bytes <> OLD.size_bytes
  OR NEW.sha256 IS NOT OLD.sha256 OR NEW.uploaded_by <> OLD.uploaded_by
)
BEGIN
  SELECT RAISE(ABORT, 'immutable asset');
END;
--> statement-breakpoint
-- Tener una clave no sustituye la verificación del objeto antes de publicar en E4.
CREATE TRIGGER revision_public_media BEFORE UPDATE OF state ON project_revisions
WHEN NEW.state = 'published' AND EXISTS (
  SELECT 1 FROM revision_assets ra JOIN assets a ON a.id = ra.asset_id
  WHERE ra.revision_id = OLD.id AND (a.public_key IS NULL OR trim(a.public_key) = '')
)
BEGIN
  SELECT RAISE(ABORT, 'missing public key');
END;
--> statement-breakpoint
CREATE TRIGGER asset_keep_public_key BEFORE UPDATE OF public_key ON assets
WHEN NEW.public_key IS NOT OLD.public_key AND EXISTS (
  SELECT 1 FROM revision_assets ra JOIN project_revisions r ON r.id = ra.revision_id
  WHERE ra.asset_id = OLD.id AND r.state = 'published'
)
BEGIN
  SELECT RAISE(ABORT, 'published asset');
END;
--> statement-breakpoint
-- Los vínculos se sustituyen con DELETE + INSERT; UPDATE solo permite reordenar
-- o cambiar el texto alternativo dentro del mismo borrador.
CREATE TRIGGER media_insert BEFORE INSERT ON revision_assets
WHEN NOT EXISTS (
  SELECT 1 FROM project_revisions r JOIN projects p ON p.id = r.project_id
  WHERE r.id = NEW.revision_id AND r.state = 'draft' AND p.archived_at IS NULL
) OR NOT EXISTS (SELECT 1 FROM assets WHERE id = NEW.asset_id AND status = 'ready')
BEGIN
  SELECT RAISE(ABORT, 'expected editable draft and ready asset');
END;
--> statement-breakpoint
CREATE TRIGGER media_update BEFORE UPDATE ON revision_assets
WHEN NEW.revision_id <> OLD.revision_id OR NEW.asset_id <> OLD.asset_id
  OR NEW.project_id <> OLD.project_id OR NEW.kind <> OLD.kind OR NOT EXISTS (
    SELECT 1 FROM project_revisions r JOIN projects p ON p.id = r.project_id
    WHERE r.id = OLD.revision_id AND r.state = 'draft' AND p.archived_at IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'invalid media change');
END;
--> statement-breakpoint
CREATE TRIGGER media_delete BEFORE DELETE ON revision_assets
WHEN NOT EXISTS (
  SELECT 1 FROM project_revisions r JOIN projects p ON p.id = r.project_id
  WHERE r.id = OLD.revision_id AND r.state = 'draft' AND p.archived_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'protected media');
END;
