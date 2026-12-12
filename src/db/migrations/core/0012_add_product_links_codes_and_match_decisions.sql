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
	`source` text NOT NULL,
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
-- `www.` taken off, then one trailing slash. `domain` is `domainOf`
-- (lib/domain) in SQL: the host of an https link, without its port, one
-- trailing dot and a leading `www.`. A link is kept only where those string
-- steps give the host a URL parser gives: an https link whose authority is
-- letters, digits, dots and hyphens, with a port of digits only, no label
-- `xn--`, and a last label that starts with a letter, so it is a name rather
-- than an address. Any other link gets no row. A link of a product whose
-- enrichment is done was read: its `last_read_at` is the product's newest
-- snapshot, or the product's creation where it kept none.
-- test/products/link-backfill.test.ts runs this statement against both.
-- Each step is MATERIALIZED, since a flattened chain repeats every step inside
-- the next and runs D1 out of memory.
INSERT OR IGNORE INTO `product_links` (`id`, `product_id`, `url`, `url_key`, `domain`, `first_seen_at`, `last_read_at`)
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
  SELECT `id`, `source_url`, `created_at`, substr(`page`, 9) AS `u`
  FROM `paged` WHERE `page` LIKE 'https://%'
), `bare` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `u`,
    CASE WHEN `u` LIKE 'www.%' THEN substr(`u`, 5) ELSE `u` END AS `b`
  FROM `unschemed`
), `keyed` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `u`,
    CASE WHEN `b` LIKE '%/' THEN substr(`b`, 1, length(`b`) - 1) ELSE `b` END AS `url_key`
  FROM `bare`
), `authorities` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `url_key`,
    substr(`u`, 1, instr(`u` || '/', '/') - 1) AS `authority`
  FROM `keyed`
), `ported` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `url_key`, `authority`,
    CASE WHEN instr(`authority`, ':') > 0 THEN substr(`authority`, 1, instr(`authority`, ':') - 1) ELSE `authority` END AS `hostname`,
    CASE WHEN instr(`authority`, ':') > 0 THEN substr(`authority`, instr(`authority`, ':') + 1) ELSE '' END AS `port`
  FROM `authorities`
), `rooted` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `url_key`, `authority`, `port`,
    CASE WHEN `hostname` LIKE '%.' THEN substr(`hostname`, 1, length(`hostname`) - 1) ELSE `hostname` END AS `host`
  FROM `ported`
), `named` AS MATERIALIZED (
  SELECT `id`, `source_url`, `created_at`, `url_key`,
    CASE WHEN `host` LIKE 'www.%' THEN substr(`host`, 5) ELSE `host` END AS `domain`
  FROM `rooted`
  WHERE `authority` NOT GLOB '*[^a-z0-9.:-]*'
    AND `port` NOT GLOB '*[^0-9]*' AND length(`port`) <= 5 AND CAST(`port` AS INTEGER) <= 65535
    AND `host` NOT GLOB 'xn--*' AND `host` NOT GLOB '*.xn--*'
    AND substr(`host`, length(rtrim(`host`, 'abcdefghijklmnopqrstuvwxyz0123456789-')) + 1, 1) GLOB '[a-z]'
)
SELECT lower(hex(randomblob(16))), `named`.`id`, `named`.`source_url`, `named`.`url_key`, `named`.`domain`,
  `named`.`created_at`,
  CASE WHEN `products`.`extraction_status` = 'done' THEN coalesce(
    (SELECT max(`fetched_at`) / 1000 FROM `product_snapshots` WHERE `product_snapshots`.`product_id` = `named`.`id`),
    `products`.`created_at`
  ) END
FROM `named` JOIN `products` ON `products`.`id` = `named`.`id`;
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
