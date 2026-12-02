CREATE TABLE `idempotency_keys` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency_keys_pk` ON `idempotency_keys` (`user_id`,`kind`,`idempotency_key`);--> statement-breakpoint
ALTER TABLE `notification_preferences` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `outfit_entries` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `count_in_totals_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `public_profile_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `public_closet_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_profiles` ADD `default_audience_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Design 321: a kit photo's key moves from its own row to idempotency_keys,
-- where it outlives the photo. Keys stored before this migration come with
-- it, so a retry of an upload that landed before the deploy still answers
-- the photo it made.
INSERT INTO `idempotency_keys` (`user_id`, `kind`, `idempotency_key`, `target_id`, `created_at`)
SELECT `outfit_entries`.`user_id`, 'entry_photo', `entry_photos`.`idempotency_key`, `entry_photos`.`photo_key`, unixepoch()
FROM `entry_photos`
INNER JOIN `outfit_entries` ON `outfit_entries`.`id` = `entry_photos`.`entry_id`
WHERE `entry_photos`.`idempotency_key` IS NOT NULL
ON CONFLICT DO NOTHING;
