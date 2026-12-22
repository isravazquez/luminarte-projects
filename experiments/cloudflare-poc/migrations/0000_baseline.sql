CREATE TABLE `revision_assets` (
	`revision_id` text NOT NULL,
	`kind` text NOT NULL,
	`position` integer NOT NULL,
	`storage_key` text NOT NULL,
	PRIMARY KEY(`revision_id`, `kind`, `position`),
	FOREIGN KEY (`revision_id`) REFERENCES `project_revisions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "valid_media" CHECK("revision_assets"."kind" IN ('model','image','video') AND "revision_assets"."position" >= 0
    AND ("revision_assets"."kind" <> 'model' OR "revision_assets"."position" = 0))
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	CONSTRAINT "slug_format" CHECK(length("projects"."slug") > 0 AND "projects"."slug" NOT GLOB '*[^a-z0-9-]*')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE INDEX `projects_recent` ON `projects` (`updated_at`,`id`);--> statement-breakpoint
CREATE TABLE `project_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`state` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "valid_state" CHECK("project_revisions"."state" IN ('draft','published'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revision_state` ON `project_revisions` (`project_id`,`state`);