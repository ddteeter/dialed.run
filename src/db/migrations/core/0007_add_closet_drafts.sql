CREATE TABLE `closet_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`url` text NOT NULL,
	`read_id` text,
	`reads_back_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `closet_drafts_user_url` ON `closet_drafts` (`user_id`,`url`);--> statement-breakpoint
CREATE INDEX `closet_drafts_user_created` ON `closet_drafts` (`user_id`,`created_at`);