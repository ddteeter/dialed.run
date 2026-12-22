ALTER TABLE `runs` ADD `external_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `runs_external` ON `runs` (`user_id`,`source`,`external_id`);