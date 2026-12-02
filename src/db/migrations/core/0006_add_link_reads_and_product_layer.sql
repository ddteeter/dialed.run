CREATE TABLE `link_reads` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`status` text NOT NULL,
	`extracted` text,
	`rung` text,
	`snapshot_r2_key` text,
	`product_id` text,
	`claimed_at` integer,
	`tries` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `link_reads_url` ON `link_reads` (`url`);--> statement-breakpoint
CREATE INDEX `link_reads_product` ON `link_reads` (`product_id`);--> statement-breakpoint
CREATE INDEX `link_reads_pending` ON `link_reads` (`claimed_at`) WHERE "link_reads"."status" = 'pending';--> statement-breakpoint
ALTER TABLE `products` ADD `layer` text;--> statement-breakpoint
-- Design 318: every product that already has a link is a catalogue hit.
-- One row per link; where two products share one, the older keeps it.
INSERT OR IGNORE INTO `link_reads` (`id`, `url`, `status`, `product_id`, `created_at`)
SELECT lower(hex(randomblob(16))), `source_url`, 'done', `id`, `created_at`
FROM `products`
WHERE `source_url` IS NOT NULL
ORDER BY `created_at`, `id`;
