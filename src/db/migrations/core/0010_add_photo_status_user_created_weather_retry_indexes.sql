CREATE INDEX `entry_photos_entry_status` ON `entry_photos` (`entry_id`,`screen_status`);--> statement-breakpoint
CREATE INDEX `imports_run` ON `imports` (`run_id`);--> statement-breakpoint
CREATE INDEX `runs_weather_pending` ON `runs` (`user_id`,`started_at`) WHERE "runs"."weather_status" = 'pending';--> statement-breakpoint
CREATE INDEX `user_created_at` ON `user` (`created_at`);