CREATE TABLE `media_gc` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`asset_id` text,
	`etag` text NOT NULL,
	`first_unreferenced_at` integer NOT NULL,
	`next_check_at` integer NOT NULL,
	`state` text DEFAULT 'quarantined' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`error` text,
	CONSTRAINT "gc_state" CHECK("media_gc"."state" in ('quarantined','deleting') and "media_gc"."version">=0
    and "media_gc"."next_check_at">="media_gc"."first_unreferenced_at"+604800)
);
--> statement-breakpoint
CREATE INDEX `gc_due` ON `media_gc` (`state`,`next_check_at`);
--> statement-breakpoint
CREATE TABLE `media_uploads` (
	`id` text PRIMARY KEY NOT NULL,
	`operation_id` text NOT NULL,
	`slot` integer NOT NULL,
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`mode` text NOT NULL,
	`base` text NOT NULL,
	`intent` text NOT NULL,
	`source_id` text,
	`asset_id` text NOT NULL,
	`model_asset_id` text,
	`kind` text NOT NULL,
	`original_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`method` text NOT NULL,
	`pending_key` text,
	`final_key` text,
	`multipart_id` text,
	`etag` text,
	`status` text DEFAULT 'reserved' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`lease_until` integer,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	`error` text,
	`result` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "upload_intent" CHECK("media_uploads"."slot" between 0 and 24 and "media_uploads"."mode" in ('new','edit','copy')
    and json_valid("media_uploads"."base") and length("media_uploads"."intent")=64 and "media_uploads"."intent" not glob '*[^0-9a-f]*'
    and length("media_uploads"."sha256")=64 and "media_uploads"."sha256" not glob '*[^0-9a-f]*'
    and length("media_uploads"."original_name") between 1 and 255),
	CONSTRAINT "upload_format" CHECK(typeof("media_uploads"."size_bytes")='integer' and "media_uploads"."size_bytes">0
    and ("media_uploads"."kind"='usdz')=("media_uploads"."model_asset_id" is not null)
    and (("media_uploads"."kind"='image' and "media_uploads"."mime_type" in ('image/jpeg','image/png','image/webp') and "media_uploads"."size_bytes"<=12*1048576)
      or ("media_uploads"."kind"='model' and "media_uploads"."mime_type"='model/gltf-binary' and "media_uploads"."size_bytes"<=100*1048576)
      or ("media_uploads"."kind"='usdz' and "media_uploads"."mime_type"='model/vnd.usdz+zip' and "media_uploads"."size_bytes"<=100*1048576)
      or ("media_uploads"."kind"='video' and "media_uploads"."mime_type"='video/mp4' and "media_uploads"."size_bytes"<=220*1048576))),
	CONSTRAINT "upload_transport" CHECK(("media_uploads"."method"='multipart' or "media_uploads"."multipart_id" is null)
    and ("media_uploads"."method"='reuse')=("media_uploads"."final_key" is null)
    and ("media_uploads"."method" in ('copy','reuse'))=("media_uploads"."source_id" is not null)
    and ("media_uploads"."pending_key" is null)=("media_uploads"."source_id" is not null)
    and ("media_uploads"."method" in ('copy','reuse') or "media_uploads"."method"=case when "media_uploads"."size_bytes"<33554432 then 'put' else 'multipart' end)),
	CONSTRAINT "upload_state" CHECK("media_uploads"."status" in ('reserved','uploading','verifying','prepared','committed','failed','cancelled','expired')
    and "media_uploads"."version">=0 and "media_uploads"."expires_at">"media_uploads"."created_at"
    and ("media_uploads"."status"='verifying')=("media_uploads"."lease_until" is not null)
    and ("media_uploads"."status"='committed')=("media_uploads"."result" is not null)
    and ("media_uploads"."result" is null or json_valid("media_uploads"."result"))
    and ("media_uploads"."status" not in ('prepared','committed') or "media_uploads"."method"='reuse' or "media_uploads"."etag" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `upload_slot` ON `media_uploads` (`operation_id`,`slot`);
--> statement-breakpoint
CREATE INDEX `upload_owner` ON `media_uploads` (`user_id`,`status`,`expires_at`);
--> statement-breakpoint
CREATE INDEX `upload_sweep` ON `media_uploads` (`status`,`expires_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `upload_pending` ON `media_uploads` (`pending_key`) WHERE "media_uploads"."pending_key" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX `upload_final` ON `media_uploads` (`final_key`) WHERE "media_uploads"."final_key" is not null;
--> statement-breakpoint
CREATE INDEX `upload_source` ON `media_uploads` (`source_id`) WHERE "media_uploads"."source_id" is not null;
--> statement-breakpoint
-- Mantener las FK activas. Conservar la cadena anterior hasta copiar las tres tablas.
DROP TRIGGER asset_keep_content;
--> statement-breakpoint
DROP TRIGGER revision_public_media;
--> statement-breakpoint
DROP TRIGGER asset_keep_public_key;
--> statement-breakpoint
DROP TRIGGER media_insert;
--> statement-breakpoint
DROP TRIGGER media_update;
--> statement-breakpoint
DROP TRIGGER media_delete;
--> statement-breakpoint
DROP TRIGGER options_insert;
--> statement-breakpoint
DROP TRIGGER options_update;
--> statement-breakpoint
DROP TRIGGER options_delete;
--> statement-breakpoint
ALTER TABLE revision_options RENAME TO old_revision_options;
--> statement-breakpoint
ALTER TABLE revision_assets RENAME TO old_revision_assets;
--> statement-breakpoint
ALTER TABLE assets RENAME TO old_assets;
--> statement-breakpoint
DROP INDEX revision_order;
--> statement-breakpoint
DROP INDEX asset_references;
--> statement-breakpoint
DROP INDEX assets_storage_key_unique;
--> statement-breakpoint
DROP INDEX assets_public_key_unique;
--> statement-breakpoint
DROP INDEX asset_owner_kind;
--> statement-breakpoint
DROP INDEX asset_content;
--> statement-breakpoint
DROP INDEX assets_recent;
--> statement-breakpoint
CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`kind` text NOT NULL,
	`storage_key` text NOT NULL,
	`public_key` text,
	`original_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "asset_format" CHECK(typeof("assets"."size_bytes") = 'integer' and "assets"."size_bytes" > 0 and (
    ("assets"."kind" = 'model' and "assets"."mime_type" = 'model/gltf-binary' and "assets"."size_bytes" <= 100*1048576)
    or ("assets"."kind" = 'usdz' and "assets"."mime_type" = 'model/vnd.usdz+zip' and "assets"."size_bytes" <= 100*1048576)
    or ("assets"."kind" = 'image' and "assets"."mime_type" in ('image/jpeg','image/png','image/webp') and "assets"."size_bytes" <= 12*1048576)
    or ("assets"."kind" = 'video' and "assets"."mime_type" = 'video/mp4' and "assets"."size_bytes" <= 220*1048576))),
	CONSTRAINT "asset_status" CHECK("assets"."status" in ('pending','ready','failed')
    and ("assets"."status" <> 'ready' or "assets"."sha256" is not null)
    and ("assets"."status" = 'ready' or "assets"."public_key" is null)),
	CONSTRAINT "asset_digest" CHECK("assets"."sha256" is null or (length("assets"."sha256") = 64 and "assets"."sha256" not glob '*[^0-9a-f]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_storage_key_unique` ON `assets` (`storage_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_public_key_unique` ON `assets` (`public_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_owner_kind` ON `assets` (`id`,`project_id`,`kind`);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_content` ON `assets` (`project_id`,`sha256`) WHERE "assets"."status" = 'ready';
--> statement-breakpoint
CREATE INDEX `assets_recent` ON `assets` (`project_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE TABLE `revision_assets` (
	`revision_id` text NOT NULL,
	`project_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`kind` text NOT NULL,
	`position` integer NOT NULL,
	`alt_text` text,
	`model_asset_id` text,
	PRIMARY KEY(`revision_id`, `asset_id`),
	FOREIGN KEY (`revision_id`,`project_id`) REFERENCES `project_revisions`(`id`,`project_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`,`project_id`,`kind`) REFERENCES `assets`(`id`,`project_id`,`kind`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revision_id`,`model_asset_id`) REFERENCES `revision_assets`(`revision_id`,`asset_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_pair" CHECK(("revision_assets"."kind" = 'usdz') = ("revision_assets"."model_asset_id" is not null)
    and ("revision_assets"."model_asset_id" is null or "revision_assets"."model_asset_id" <> "revision_assets"."asset_id")),
	CONSTRAINT "media_position" CHECK(typeof("revision_assets"."position") = 'integer' and "revision_assets"."position" >= 0
    and ("revision_assets"."kind" not in ('model','usdz') or "revision_assets"."position" = 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revision_order` ON `revision_assets` (`revision_id`,`kind`,`position`);
--> statement-breakpoint
CREATE INDEX `asset_references` ON `revision_assets` (`asset_id`,`revision_id`);
--> statement-breakpoint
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
INSERT INTO `assets`("id", "project_id", "kind", "storage_key", "public_key", "original_name", "mime_type", "size_bytes", "sha256", "status", "uploaded_by", "created_at", "updated_at") SELECT "id", "project_id", "kind", "storage_key", "public_key", "original_name", "mime_type", "size_bytes", "sha256", "status", "uploaded_by", "created_at", "updated_at" FROM `old_assets`;
--> statement-breakpoint
INSERT INTO `revision_assets`("revision_id", "project_id", "asset_id", "kind", "position", "alt_text", "model_asset_id") SELECT "revision_id", "project_id", "asset_id", "kind", "position", "alt_text", NULL FROM `old_revision_assets`;
--> statement-breakpoint
INSERT INTO revision_options(revision_id,rich_text,cover_id,bloom) SELECT revision_id,rich_text,cover_id,bloom FROM old_revision_options;
--> statement-breakpoint
DROP TABLE old_revision_options;
--> statement-breakpoint
DROP TABLE old_revision_assets;
--> statement-breakpoint
DROP TABLE old_assets;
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
WHEN NEW.model_asset_id IS NOT OLD.model_asset_id OR NEW.revision_id <> OLD.revision_id OR NEW.asset_id <> OLD.asset_id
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE TRIGGER media_model BEFORE INSERT ON revision_assets
WHEN NEW.kind='usdz' AND NOT EXISTS (
  SELECT 1 FROM revision_assets WHERE revision_id=NEW.revision_id
    AND asset_id=NEW.model_asset_id AND kind='model'
)
BEGIN
  SELECT RAISE(ABORT,'invalid USDZ model');
END;
--> statement-breakpoint
-- Toda referencia nueva cancela la cuarentena, pero nunca una eliminación reclamada.
CREATE TRIGGER media_pin BEFORE INSERT ON revision_assets
BEGIN
  SELECT RAISE(ABORT,'editorial:conflict') WHERE EXISTS (
    SELECT 1 FROM assets a JOIN media_gc g ON g.storage_key=a.storage_key
    WHERE a.id=NEW.asset_id AND g.state='deleting'
  );
  DELETE FROM media_gc WHERE storage_key=(SELECT storage_key FROM assets WHERE id=NEW.asset_id);
END;
--> statement-breakpoint
CREATE TRIGGER asset_pin BEFORE INSERT ON assets
BEGIN
  SELECT RAISE(ABORT,'editorial:conflict') WHERE EXISTS (
    SELECT 1 FROM media_gc WHERE storage_key=NEW.storage_key AND state='deleting'
  );
  DELETE FROM media_gc WHERE storage_key=NEW.storage_key;
END;
--> statement-breakpoint
CREATE TRIGGER upload_pin BEFORE INSERT ON media_uploads
BEGIN
  SELECT RAISE(ABORT,'editorial:conflict') WHERE EXISTS (
    SELECT 1 FROM media_gc WHERE state='deleting' AND storage_key IN (
      NEW.pending_key,NEW.final_key,(SELECT storage_key FROM assets WHERE id=NEW.source_id))
  );
  DELETE FROM media_gc WHERE storage_key IN (
    NEW.pending_key,NEW.final_key,(SELECT storage_key FROM assets WHERE id=NEW.source_id));
END;
--> statement-breakpoint
CREATE TRIGGER upload_transition BEFORE UPDATE ON media_uploads
WHEN NEW.version<>OLD.version+1 OR OLD.status IN ('committed','expired','cancelled','failed')
  OR NEW.id<>OLD.id OR NEW.operation_id<>OLD.operation_id OR NEW.slot<>OLD.slot
  OR NEW.user_id<>OLD.user_id OR NEW.project_id<>OLD.project_id OR NEW.mode<>OLD.mode
  OR NEW.base<>OLD.base OR NEW.intent<>OLD.intent OR NEW.asset_id<>OLD.asset_id
  OR NEW.model_asset_id IS NOT OLD.model_asset_id OR NEW.source_id IS NOT OLD.source_id
  OR NEW.kind<>OLD.kind OR NEW.mime_type<>OLD.mime_type OR NEW.size_bytes<>OLD.size_bytes
  OR NEW.original_name<>OLD.original_name OR NEW.sha256<>OLD.sha256 OR NEW.method<>OLD.method
  OR NEW.pending_key IS NOT OLD.pending_key OR NEW.final_key IS NOT OLD.final_key
  OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
  OR (OLD.multipart_id IS NOT NULL AND NEW.multipart_id IS NOT OLD.multipart_id)
  OR (OLD.status='prepared' AND NEW.etag IS NOT OLD.etag)
  OR NOT (
    (NEW.status='expired' AND OLD.expires_at<=unixepoch())
    OR (OLD.expires_at>unixepoch() AND (
      NEW.status IN ('cancelled','failed')
      OR (OLD.status='reserved' AND NEW.status='uploading' AND OLD.method IN ('put','multipart'))
      OR (NEW.status='verifying' AND (OLD.status='uploading'
        OR (OLD.status='reserved' AND OLD.method='copy')
        OR (OLD.status='verifying' AND OLD.lease_until<=unixepoch())))
      OR (OLD.status='verifying' AND NEW.status='prepared' AND OLD.lease_until>unixepoch())
      OR (OLD.status='prepared' AND NEW.status='committed')
    ))
  )
BEGIN
  SELECT RAISE(ABORT,'editorial:conflict');
END;
