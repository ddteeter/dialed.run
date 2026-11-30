CREATE TABLE `weather_forecasts` (
	`lat_r` real NOT NULL,
	`lng_r` real NOT NULL,
	`hour_bucket` integer NOT NULL,
	`temp_c` real NOT NULL,
	`feels_like_c` real NOT NULL,
	`humidity` real NOT NULL,
	`wind_kph` real NOT NULL,
	`precip_mm` real NOT NULL,
	`condition` text NOT NULL,
	`time_zone` text,
	`fetched_at` integer NOT NULL,
	PRIMARY KEY(`lat_r`, `lng_r`, `hour_bucket`)
);
--> statement-breakpoint
CREATE INDEX `forecasts_hour_bucket` ON `weather_forecasts` (`hour_bucket`);