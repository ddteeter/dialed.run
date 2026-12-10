CREATE TABLE `brand_domains` (
	`domain` text PRIMARY KEY NOT NULL,
	`brand_id` text NOT NULL,
	`added_by` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `brand_domains_brand` ON `brand_domains` (`brand_id`);--> statement-breakpoint
CREATE TABLE `product_codes` (
	`brand_id` text NOT NULL,
	`kind` text NOT NULL,
	`code` text NOT NULL,
	`product_id` text NOT NULL,
	PRIMARY KEY(`brand_id`, `kind`, `code`)
);
--> statement-breakpoint
CREATE TABLE `product_links` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`url` text NOT NULL,
	`url_key` text NOT NULL,
	`domain` text NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_read_at` integer,
	`read_ok` integer,
	`availability` text,
	`pinned_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `product_links_product_url` ON `product_links` (`product_id`,`url_key`);--> statement-breakpoint
CREATE TABLE `product_match_decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`brand_id` text NOT NULL,
	`path` text NOT NULL,
	`facts` text NOT NULL,
	`candidates` text NOT NULL,
	`rule` text NOT NULL,
	`model` text,
	`probability` real,
	`threshold` real,
	`product_id` text,
	`tokens` integer,
	`error` text
);
--> statement-breakpoint
-- Design 364 section 2. Every product link so far becomes the first row of
-- its product in `product_links`. `url_key` is `urlKey` (modules/products/links)
-- in SQL, so lower case, the query and fragment cut, the scheme and a leading
-- `www.` taken off, then one trailing slash. `domain` is the host of the key
-- without a port or a trailing dot, which is `domainOf` for a stored https
-- link. test/products/link-backfill.test.ts runs this statement against both.
-- Each step is MATERIALIZED, since a flattened chain repeats every step inside
-- the next and runs D1 out of memory.
INSERT OR IGNORE INTO `product_links` (`id`, `product_id`, `url`, `url_key`, `domain`, `first_seen_at`)
WITH `lowered` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, lower(`source_url`) AS `l`
  FROM `products` WHERE `source_url` IS NOT NULL
), `paged` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, substr(`l`, 1, CASE
    WHEN instr(`l`, '?') = 0 AND instr(`l`, '#') = 0 THEN length(`l`)
    WHEN instr(`l`, '?') = 0 THEN instr(`l`, '#') - 1
    WHEN instr(`l`, '#') = 0 THEN instr(`l`, '?') - 1
    ELSE min(instr(`l`, '?'), instr(`l`, '#')) - 1
  END) AS `page` FROM `lowered`
), `unschemed` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, CASE
    WHEN `page` LIKE 'https://%' THEN substr(`page`, 9)
    WHEN `page` LIKE 'http://%' THEN substr(`page`, 8)
    ELSE `page`
  END AS `u` FROM `paged`
), `bare` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`,
    CASE WHEN `u` LIKE 'www.%' THEN substr(`u`, 5) ELSE `u` END AS `b`
  FROM `unschemed`
), `keyed` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`,
    CASE WHEN `b` LIKE '%/' THEN substr(`b`, 1, length(`b`) - 1) ELSE `b` END AS `url_key`
  FROM `bare`
), `hosted` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `url_key`,
    substr(`url_key`, 1, instr(`url_key` || '/', '/') - 1) AS `host`
  FROM `keyed`
)
SELECT lower(hex(randomblob(16))), `id`, `source_url`, `url_key`,
  rtrim(CASE WHEN instr(`host`, ':') > 0 THEN substr(`host`, 1, instr(`host`, ':') - 1) ELSE `host` END, '.'),
  `created_at`
FROM `hosted`;
--> statement-breakpoint
-- Design 364 section 1. The curated brands and their own domains, generated
-- from BRAND_DOMAINS (modules/products/brand-domains) with the real
-- normalizeIdentity. Each row joins its brand by `normalized`, so a brand
-- missing from this database seeds nothing, and OR IGNORE makes it
-- re-runnable. test/products/brand-domains.test.ts holds it to the data.
INSERT OR IGNORE INTO `brand_domains` (`domain`, `brand_id`, `added_by`, `created_at`)
SELECT `seed`.`domain`, `brands`.`id`, 'seed', 1796860800
FROM (
  SELECT `column1` AS `domain`, `column2` AS `normalized` FROM (VALUES
  ('nike.com', 'nike'),
  ('adidas.com', 'adidas'),
  ('adidas.co.uk', 'adidas'),
  ('adidas.de', 'adidas'),
  ('adidas.fr', 'adidas'),
  ('adidas.it', 'adidas'),
  ('adidas.es', 'adidas'),
  ('adidas.nl', 'adidas'),
  ('adidas.ca', 'adidas'),
  ('adidas.com.au', 'adidas'),
  ('adidas.jp', 'adidas'),
  ('brooksrunning.com', 'brooks'),
  ('brooksrunning.co.uk', 'brooks'),
  ('brooksrunning.eu', 'brooks'),
  ('saucony.com', 'saucony'),
  ('saucony.co.uk', 'saucony'),
  ('asics.com', 'asics'),
  ('newbalance.com', 'new balance'),
  ('newbalance.co.uk', 'new balance'),
  ('newbalance.ca', 'new balance'),
  ('newbalance.com.au', 'new balance'),
  ('newbalance.de', 'new balance'),
  ('newbalance.fr', 'new balance'),
  ('newbalance.es', 'new balance'),
  ('newbalance.it', 'new balance'),
  ('newbalance.eu', 'new balance'),
  ('hoka.com', 'hoka'),
  ('on.com', 'on'),
  ('on-running.com', 'on'),
  ('altrarunning.com', 'altra'),
  ('mizuno.com', 'mizuno'),
  ('mizunousa.com', 'mizuno'),
  ('salomon.com', 'salomon'),
  ('merrell.com', 'merrell'),
  ('merrell.ca', 'merrell'),
  ('merrell.co.uk', 'merrell'),
  ('merrell.eu', 'merrell'),
  ('underarmour.com', 'under armour'),
  ('underarmour.co.uk', 'under armour'),
  ('thenorthface.com', 'the north face'),
  ('patagonia.com', 'patagonia'),
  ('patagonia.ca', 'patagonia'),
  ('patagonia.com.au', 'patagonia'),
  ('patagonia.jp', 'patagonia'),
  ('arcteryx.com', 'arc teryx'),
  ('rab.equipment', 'rab'),
  ('montane.com', 'montane'),
  ('craftsportswear.com', 'craft'),
  ('craftsports.us', 'craft'),
  ('icebreaker.com', 'icebreaker'),
  ('smartwool.com', 'smartwool'),
  ('smartwool.co.uk', 'smartwool'),
  ('darntough.com', 'darn tough'),
  ('feetures.com', 'feetures'),
  ('balega.com', 'balega'),
  ('tracksmith.com', 'tracksmith'),
  ('janji.com', 'janji'),
  ('cieleathletics.com', 'ciele athletics'),
  ('districtvision.com', 'district vision'),
  ('runinrabbit.com', 'rabbit'),
  ('banditrunning.com', 'bandit running'),
  ('satisfyrunning.com', 'satisfy'),
  ('soarrunning.com', 'soar running'),
  ('pathprojects.com', 'path projects'),
  ('cotopaxi.com', 'cotopaxi'),
  ('outdoorvoices.com', 'outdoor voices'),
  ('lululemon.com', 'lululemon'),
  ('lululemon.co.uk', 'lululemon'),
  ('lululemon.com.au', 'lululemon'),
  ('lululemon.ca', 'lululemon'),
  ('gymshark.com', 'gymshark'),
  ('2xu.com', '2xu'),
  ('compressport.com', 'compressport'),
  ('ceprunning.com', 'cep'),
  ('cepcompression.com', 'cep'),
  ('injinji.com', 'injinji'),
  ('buff.com', 'buff'),
  ('buffusa.com', 'buff'),
  ('nathansports.com', 'nathan'),
  ('ultraspire.com', 'ultraspire'),
  ('orangemud.com', 'orange mud'),
  ('nakedsportsinnovations.com', 'naked running band'),
  ('nakedrunningband.com', 'naked running band'),
  ('goodr.com', 'goodr'),
  ('oakley.com', 'oakley'),
  ('julbo.com', 'julbo'),
  ('julbo.us', 'julbo')
  )
) AS `seed`
JOIN `brands` ON `brands`.`normalized` = `seed`.`normalized`;
--> statement-breakpoint
ALTER TABLE `link_reads` ADD `landed_url` text;--> statement-breakpoint
ALTER TABLE `products` ADD `name_corrected_at` integer;--> statement-breakpoint
-- Design 364 section 3. A name the Desk already corrected keeps its lock:
-- when its last applied name correction was decided, or filed if no
-- decision time was kept.
UPDATE `products` SET `name_corrected_at` = (
  SELECT max(coalesce(`decided_at`, `created_at`)) FROM `product_corrections`
  WHERE `product_corrections`.`product_id` = `products`.`id`
    AND `field` = 'name' AND `status` = 'applied'
)
WHERE EXISTS (
  SELECT 1 FROM `product_corrections`
  WHERE `product_corrections`.`product_id` = `products`.`id`
    AND `field` = 'name' AND `status` = 'applied'
);
