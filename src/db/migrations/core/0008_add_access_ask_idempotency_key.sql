ALTER TABLE `access_asks` ADD `idempotency_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `access_asks_idempotency` ON `access_asks` (`email`,`idempotency_key`);