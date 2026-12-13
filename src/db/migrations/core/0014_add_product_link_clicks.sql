CREATE TABLE `product_link_clicks` (
	`owner_id` text NOT NULL,
	`product_id` text NOT NULL,
	`day` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `product_id`, `day`)
);
--> statement-breakpoint
CREATE INDEX `product_link_clicks_day` ON `product_link_clicks` (`day`);