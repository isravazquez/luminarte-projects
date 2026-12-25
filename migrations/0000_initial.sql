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
    or ("assets"."kind" = 'image' and "assets"."mime_type" in ('image/jpeg','image/png','image/webp') and "assets"."size_bytes" <= 12*1048576)
    or ("assets"."kind" = 'video' and "assets"."mime_type" = 'video/mp4' and "assets"."size_bytes" <= 220*1048576))),
	CONSTRAINT "asset_status" CHECK("assets"."status" in ('pending','ready','failed')
    and ("assets"."status" <> 'ready' or "assets"."sha256" is not null)
    and ("assets"."status" = 'ready' or "assets"."public_key" is null)),
	CONSTRAINT "asset_digest" CHECK("assets"."sha256" is null or (length("assets"."sha256") = 64 and "assets"."sha256" not glob '*[^0-9a-f]*'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_storage_key_unique` ON `assets` (`storage_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `assets_public_key_unique` ON `assets` (`public_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `asset_owner_kind` ON `assets` (`id`,`project_id`,`kind`);--> statement-breakpoint
CREATE UNIQUE INDEX `asset_content` ON `assets` (`project_id`,`sha256`) WHERE "assets"."status" = 'ready';--> statement-breakpoint
CREATE INDEX `assets_recent` ON `assets` (`project_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `revision_assets` (
	`revision_id` text NOT NULL,
	`project_id` text NOT NULL,
	`asset_id` text NOT NULL,
	`kind` text NOT NULL,
	`position` integer NOT NULL,
	`alt_text` text,
	PRIMARY KEY(`revision_id`, `asset_id`),
	FOREIGN KEY (`revision_id`,`project_id`) REFERENCES `project_revisions`(`id`,`project_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`,`project_id`,`kind`) REFERENCES `assets`(`id`,`project_id`,`kind`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "media_position" CHECK(typeof("revision_assets"."position") = 'integer' and "revision_assets"."position" >= 0
    and ("revision_assets"."kind" <> 'model' or "revision_assets"."position" = 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revision_order` ON `revision_assets` (`revision_id`,`kind`,`position`);--> statement-breakpoint
CREATE INDEX `asset_references` ON `revision_assets` (`asset_id`,`revision_id`);--> statement-breakpoint
CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_subject` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider` ON `account` (`user_id`,`provider_id`);--> statement-breakpoint
CREATE TABLE `rate_limit` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`count` integer NOT NULL,
	`last_request` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rate_limit_key_unique` ON `rate_limit` (`key`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`role` text DEFAULT 'employee' NOT NULL,
	`status` text DEFAULT 'disabled' NOT NULL,
	CONSTRAINT "access_status" CHECK("user"."status" in ('pending','active','disabled')),
	CONSTRAINT "access_role" CHECK("user"."role" in ('admin','employee'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `project_events` (
	`id` integer PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`revision_id` text,
	`user_id` text NOT NULL,
	`action` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revision_id`,`project_id`) REFERENCES `project_revisions`(`id`,`project_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "event_action" CHECK("project_events"."action" in ('project_created','draft_created','draft_discarded',
    'published','unpublished','revision_restored','archived','unarchived'))
);
--> statement-breakpoint
CREATE INDEX `events_recent` ON `project_events` (`project_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`lock_version` integer DEFAULT 0 NOT NULL,
	`archived_at` integer,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "slug_format" CHECK(length("projects"."slug") between 3 and 120
    and "projects"."slug" not glob '*[^a-z0-9-]*' and "projects"."slug" not like '-%' and "projects"."slug" not like '%-'),
	CONSTRAINT "project_version" CHECK(typeof("projects"."lock_version") = 'integer' and "projects"."lock_version" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE INDEX `projects_recent` ON `projects` (`updated_at`,`id`) WHERE "projects"."archived_at" is null;--> statement-breakpoint
CREATE INDEX `projects_archived` ON `projects` (`archived_at`,`id`) WHERE "projects"."archived_at" is not null;--> statement-breakpoint
CREATE TABLE `project_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`revision_number` integer NOT NULL,
	`state` text DEFAULT 'draft' NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`edit_version` integer DEFAULT 0 NOT NULL,
	`published_by` text,
	`published_at` integer,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`published_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "revision_versions" CHECK(typeof("project_revisions"."revision_number") = 'integer' and "project_revisions"."revision_number" > 0
    and typeof("project_revisions"."edit_version") = 'integer' and "project_revisions"."edit_version" >= 0),
	CONSTRAINT "revision_publication" CHECK(
    ("project_revisions"."state" = 'draft' and "project_revisions"."published_at" is null and "project_revisions"."published_by" is null)
    or ("project_revisions"."state" in ('published','historical') and "project_revisions"."published_at" is not null
      and "project_revisions"."published_by" is not null and length(trim("project_revisions"."name")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revision_owner` ON `project_revisions` (`id`,`project_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `revision_number` ON `project_revisions` (`project_id`,`revision_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `revision_draft` ON `project_revisions` (`project_id`) WHERE "project_revisions"."state" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX `revision_published` ON `project_revisions` (`project_id`) WHERE "project_revisions"."state" = 'published';