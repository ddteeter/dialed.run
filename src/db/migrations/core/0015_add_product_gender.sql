ALTER TABLE `products` ADD `gender` text;--> statement-breakpoint
CREATE UNIQUE INDEX `products_brand_name_gender` ON `products` (`brand_id`,`normalized_name`,coalesce("gender", ''));--> statement-breakpoint
ALTER TABLE `wardrobe_items` ADD `gender` text;--> statement-breakpoint
-- The gender backfill's cutoff (design 369 §5): the products and garments
-- made before this expand are the ones it fills. One made after it was
-- made by code that writes its gender, and a null there is a runner's
-- "none", which the backfill must not turn into `men`.
INSERT INTO `cron_checkpoints` (`cron_name`, `last_run_at`) VALUES ('product-gender-backfill', unixepoch()) ON CONFLICT DO NOTHING;
