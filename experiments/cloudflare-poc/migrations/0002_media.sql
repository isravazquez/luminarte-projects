CREATE TABLE `assets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`original_name` text NOT NULL,
	`storage_key` text NOT NULL,
	`public_key` text,
	`mime` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`uploaded_by` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "asset_values" CHECK("assets"."size_bytes" > 0 AND "assets"."position" >= 0 AND length("assets"."sha256") = 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assets_storage_key_unique` ON `assets` (`storage_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `assets_public_key_unique` ON `assets` (`public_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `asset_content` ON `assets` (`project_id`,`sha256`);--> statement-breakpoint
CREATE INDEX `asset_order` ON `assets` (`project_id`,`position`,`id`);