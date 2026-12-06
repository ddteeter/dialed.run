CREATE TABLE `cities` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`region_code` text,
	`region` text,
	`region_key` text,
	`country_code` text NOT NULL,
	`country_code3` text NOT NULL,
	`country` text NOT NULL,
	`country_key` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`population` integer NOT NULL,
	`time_zone` text,
	`loaded_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `city_names` (
	`key` text NOT NULL,
	`city_id` integer NOT NULL,
	`is_main` integer NOT NULL,
	`loaded_at` integer NOT NULL,
	PRIMARY KEY(`key`, `city_id`)
);
