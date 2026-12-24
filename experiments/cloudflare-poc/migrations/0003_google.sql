ALTER TABLE `user` ADD COLUMN `status` text DEFAULT 'disabled' NOT NULL
  CONSTRAINT access_status CHECK(status in ('pending','active','disabled'));
--> statement-breakpoint
CREATE UNIQUE INDEX `account_subject` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider` ON `account` (`user_id`,`provider_id`);
