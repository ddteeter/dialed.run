# Design: 364 Product links, matching and outbound clicks

Design only (wave 29). Wave 30 builds it as one lane in two PRs: #1678
first, then #1680. The owner's calls (2026-12-08) are listed at the end
and recorded on #1678 and #1680.

## Problem

A product keeps the first link ever pasted (`coalesce` in
`createOrGetProduct`), often a retailer's, and a retailer's page title
becomes a product name the brand's own page doesn't match. So one
garment becomes two products and "worn by N" splits, and closet seeding
(#1421) makes it worse (#1678). Separately, `ProductLink` uses the stored
URL as its `href`, so the app has no single place to choose where a
click goes and no count of which links runners open (#1680). Both are
before public. dialed.run is a side project, so no part of this may
depend on an operator working through a queue: a cheap model decides,
every decision is logged, and when the model is unsure it makes a new
product.

## Approach — #1678

**1. Brand domains.** A new table `brand_domains` (`domain` PK in
`domainOf` form, `brand_id`, `added_by`, `created_at`). A link is the
brand's own when its domain is on the brand's list. A brand's regional
sites (`<brand>.co.uk`, `<brand>.eu`) are rows like the home site and
carry the same authority. The list is data: seeded for the curated
brands (`seed-brands.ts`) in a migration, and grown the same way, by PR.
There is no Desk form, and nothing adds a domain on its own, because a
look-alike shop could then make itself a brand's link for every runner
(owner, call 2).

**2. A product keeps several links.** A new table `product_links` (`id`,
`product_id`, `url`, `url_key`, `domain`, `first_seen_at`,
`last_read_at`, `read_ok`, `availability`, `pinned_at`; unique
`(product_id, url_key)`; at most 10 a product). No user id, as with
`link_reads`. A row is added whenever a save, a read or a Desk `link`
correction ties a link to a product. Each garment keeps its own
`product_url`, as now.

**Roles are derived, not stored.** One pure function,
`linkRoles(links, brandDomains)`, returns two picks:

| role    | used for                                      | pick, in order                                                                        |
| ------- | --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `reads` | the page enrichment reads for name and fabric | pinned; brand link last read OK; newest retailer link read OK; oldest link            |
| `shows` | the link a product surface opens              | pinned; brand link read OK and not out of stock; retailer link likewise; brand; first |

"Brand or retailer" is the domain looked up in `brand_domains` at the
time of asking, so changing a list changes every product's roles without
rewriting any. Availability is what the page's JSON-LD `offers` said at
the last read. Nothing crawls a link again just to refresh it. The
viewer's region decides neither the kept nor the shown link (owner, call 6): most
brands' own sites already send a visitor to their regional store, and a
region pick would let a cached page print one domain and open another.

**3. When a brand link arrives** for a product whose `reads` link was a
retailer's, the product is read once more from the brand link (counted
against the global fetch and model limits, not the runner's). The
ledger in `applyExtraction` already refreshes the values the machine
wrote and keeps the values a person edited, so the brand's page replaces
the retailer's facts field by field. If the brand's page names the
product differently, the product takes the brand's name, unless another
product of the brand already has that name; that case is logged for
merging (#392). A regional page that lists only one gender's
composition is read like any other, for the product it was matched to
(owner, call 8).

A product named from a retailer's long title takes its brand's name on
its own only once the match model is on, or when the Desk corrects it
(owner, 2026-12-11). Until then a brand's page is applied, its name
included, only when it agrees with the product (call 9 below).

**4. Product codes settle the easy matches.** The ladder reads `gtin*`,
`mpn`, `sku` and `productGroupID` from JSON-LD (`offers` and
`hasVariant` included) and Shopify variants' `barcode` and `sku`,
into a new optional `codes` on `extractedProductSchema`. A new table
`product_codes` (`brand_id`, `kind`, `code`, `product_id`; unique
`(brand_id, kind, code)`) maps every code up to its product, so a GTIN
for one size and colour finds the product. A GTIN (checksum-valid) is
trusted from any page. A style number (`mpn`, `sku`, `productGroupID`)
is trusted only from a brand-domain page, because a retailer's SKU is
its own number.

**5. The match decision, at create time.** One function,
`matchProduct(db, facts, deps)`, in a new sub-module
`products/matching/`. It runs wherever a new product would otherwise be
created, and takes the first rule that answers:

1. a trusted code already mapped to a product of the brand: **that
   product**;
2. the cleaned name equals an existing product's identity (D-30, as
   today): **that product**;
3. no product of the brand is close by a cheap token-overlap score:
   **new**, and the model isn't asked;
4. otherwise the model sees the incoming facts (name as read, page title,
   domain, category, type, codes, composition) and up to 8 of the
   brand's nearest products. It answers one of their ids or `new`. A
   match counts only at or above the threshold the eval sets. Below it,
   or on any failure (timeout, over `MODEL_CALLS_PER_HOUR`, unreadable
   answer), the answer is **new** (law 5).

It runs in two places:

- **A pasted link** (design 318): in the read consumer, after the
  ladder. A match sets `link_reads.product_id`, so F and the bulk-paste
  drafts fill from the existing product as a catalogue hit. The runner
  is already waiting on the read, so the decision adds no wait to the
  save.
- **A save that creates** (a typed name, or a read past its deadline):
  in `resolveProduct`, before the insert. Only rule 4 costs time, with a
  3 s timeout (owner, call 7). The outbox link for an unconfirmed
  runner (`product-link.ts`) calls the same function.

The model is behind a switch that stays off until the eval passes.
Switched off, rules 1 to 3 still run. A link's domain on brand B's list
makes the brand B, whatever the page's `brand` says.

**6. Names.** The cleaned name drops a leading brand name and a trailing
`| Shop` or `– Shop` segment. Gender and category words stay in the
name and in its identity: "Men's" and "Women's" are often different
products, and telling a retailer's "X Men's Running Socks" from the
brand's "X" is rule 4's job, not the normaliser's. The extraction field
guide's `name` changes from "as the page titles it" to "as its brand
names it, without the brand, the shop or the colour", and is re-scored
on design 318's corpus.

**7. Every decision is logged** in `product_match_decisions` (`id`,
`created_at`, `brand_id`, `path` read|save, `facts` and `candidates` as
JSON, `rule` code|exact|far|model|fallback, `model`, `probability`,
`threshold`, `product_id`, `tokens`, `error`). It holds shop data and no
user id. It is the evidence a later merge or split works from, and the
eval's source of real hard cases.

**8. Merging (#392)** stays after public (owner, call 5): a doubtful
case makes a duplicate, never a wrong match, and duplicates already show on
`/desk/duplicates`. The same `matchProduct` can later run over that
report's pairs.

## Approach — #1680

- **One route, `src/routes/out/$ref.ts`** (a server GET handler, like
  `og/kit.$entryId.ts`). `ref` is `g_<garmentId>` today. `p_<productId>`
  is reserved for a product surface, which doesn't exist yet. Parsed by
  zod, and no URL is ever taken from the request (no open redirect).
- **What a `g_` click opens:** the garment's own `product_url`. It is
  served only when the viewer could see that link on a page: their own
  garment, or one in an entry they may open, which reuses the kit
  visibility read. A `p_` click will open `linkRoles(...).shows`, chosen
  in this one place. The page prints the domain of the same pick, so a
  link never prints one place and opens another.
- **Before `p_` ships (a requirement, #1869).** A `p_` ref is held to
  every rule a `g_` ref is, and to the pick's own:
  - only from our own pages (`Sec-Fetch-Site` `same-origin` or absent),
    and only for the domain the page printed (`d`), as `g_`;
  - only a link some page shows the viewer: a product page's own rule for
    who may see it decides, as the kit's rule decides for `g_`;
  - `shows` picks only a link read OK, judges a brand link by where its
    read landed, and opens only a link that passes `deniedLinksOf`, typed
    and landed, at click time;
  - its count names no viewer, as a `g_` open's does.
- **At click:** `safety.deniedLinksOf` (typed and landed domains, design
  171). If the link is denied, hidden, missing or not visible, the route
  answers 404, with no difference between those cases. Otherwise it
  answers `302`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`.
  `robots.txt` disallows `/out/`. Kit pages stay cached as they are.
- **The count:** `product_link_clicks` (`day`, `product_id`, `owner_id`,
  `count`; PK of the three), filled by a daily rollup from an Analytics
  Engine dataset that `/out` writes one point to per open (after review;
  see "Built: PR 2"). A failed write never fails the redirect. There's no
  viewer id, IP address or user agent in either. It isn't counted for `HEAD`, for
  `Sec-Purpose`/`Purpose: prefetch`, for a missing user agent, or for one
  on a short bot and unfurler list (crawlers, Slack, Discord, iMessage,
  WhatsApp, Facebook, X, LinkedIn, Telegram). A garment with no product
  redirects but isn't counted. Rows leave with the account (the purge).
- **`ProductLink`** keeps `rel="ugc nofollow"`, the same tab and the
  printed destination domain. Only `href` becomes `/out/g_<id>`, on
  `EntryDetail`, `PublicKit` and `GarmentDetail`.
- **Privacy policy** (owner, call 4, wording approved). In "The short
  version", the sentence after "…anything you entered." becomes "It also
  counts how often product links are opened (see Your closet), and runs
  no other analytics; …" (the rest unchanged). "Your closet" gains: "**When
  someone opens a product link** on one of your garments, we add one to a
  count for that product, that day and you, the runner whose garment it
  is. The count keeps nothing about who opened it: no account, IP address
  or browser. We use it to see which product links runners actually
  open. It is deleted with your account."

## Contract touches

- **Schema (expand→contract, owner, call 3).** PR 1 is one additive core
  migration: `brand_domains` with its seed, `product_links` backfilled
  from `products.source_url`, `product_codes` and
  `product_match_decisions`. PR 2 adds `product_link_clicks`. While PR 1
  is live, code reads `product_links` and still writes `source_url` as
  the `reads` pick, so a rolled-back Worker still works. A later wave's
  contract migration stops that write and drops `source_url`
  (destructive, so it is asked again then). Numbers come at build time
  (law 11). Table exits (`tables-leave`): `product_link_clicks` leaves
  in the purge. The others are KEPT (shop data, no user id).
- **Contract-shaped:** `docs/contracts.md` §products (`source_url`,
  D-30's dedup) and `extractedProductSchema.codes`. The coordinator
  writes the D-rows.
- **Routes:** `src/routes/out/$ref.ts` (PR 2, `owner-approved` label).
- **Bindings:** none. The decision model uses the existing
  `OPENAI_API_KEY`.
- **Diagrams:** `flows/link-read.c4` and `flows/enrichment.c4` gain the
  match step and the brand re-read. There's a new flow for `/out`.

## Eval plan (before the switch is turned on)

- **Where:** `eval/match/`, beside `eval/arms/` (same page cache, record
  and report shape). Results go in `eval/results-364.md`.
- **The set:** about 80 cases built from public product pages. Each case
  is an incoming page plus the brand's nearest 8 products as production
  would pick them. Gold is the right id or `new`, and each label has its
  evidence (both URLs and the reason). Roughly 30 cases should match: a
  retailer title with brand, gender, category or colour words, a
  regional site, a discontinued piece found only at a retailer. Roughly
  50 should be `new`, at least 8 of each hard kind: v3 against v4, men's
  against women's, a colourway sold as its own product, a version
  renamed without a number, and the same family but a different item (5"
  against 7" shorts, shorts against 2-in-1).
- **Arms** (owner, call 1), 3 runs each: a baseline with no model (rules
  1 to 3 only); OpenAI's Decisions API on `gpt-6-luna`, with the choices
  being the candidate ids plus `new` and the threshold set on its
  probability; and chat-completions `gpt-6-luna@none` with a strict
  `{choice, confidence}` schema. If the Decisions arm wins, PR 1 moves
  its adapter from `eval/arms/decisions.ts` into `enrichment/model/`.
- **Pass:** **zero wrong matches** over all runs at the chosen threshold;
  at least 70% of the true matches made; typed-path p90 at most 2 s. The
  cheapest passing arm ships, along with its threshold. Cost is reported
  per 1,000 decisions; it should come to cents at about 800 input
  tokens. The changed `name` guide is re-run on design 318's corpus and
  must not score lower.

## Build plan (wave 30, one lane)

- **PR 1, #1678:** migration and seed, `product_links` and `linkRoles`
  (enrichment reads the `reads` pick), codes in the ladder,
  `products/matching/` with the model off, the decision log, the
  brand-link re-read, names, the eval, `results-364.md`, contracts,
  diagrams. The switch-on commit follows the coordinator's relay of the
  eval result.
- **PR 2, #1680:** `product_link_clicks`, the `/out` route, `ProductLink`
  on three surfaces, the bot filter, purge, robots, privacy text.
- **Later wave:** the `source_url` contract (an issue, opened by PR 1).

## Test plan

- `linkRoles` table tests (worker): every row of both picks, the domain
  list changed under it.
- `matchProduct` (worker, model faked): each rule's order, the threshold
  at, above and below, timeout, over-limit and an unreadable answer all
  give `new`, and each writes one log row.
- Codes (worker): GTIN checksum, the retailer SKU not trusted, a variant
  GTIN that maps to its product.
- The read consumer and `resolveProduct` (worker): a match becomes a
  catalogue hit, and a fallback creates as today.
- `/out` (worker): no query URL is followed; denied, hidden, invisible
  and missing links all give the same 404; bot, HEAD and prefetch
  requests aren't counted; a count failure still redirects.
- `ProductLink` (ui): the `href` is the route and the printed domain is
  the destination's. Extend the kit journey's link assertion rather than
  adding a spec.

## Issues

- Refs #1678, #1680 (closed by wave 30's build). Related: #392, #1421,
  #375. Opens: the `source_url` contract migration (in PR 1).

## Owner's calls (2026-12-08)

1. **Model:** the eval compares the Decisions API and chat-completions on
   `gpt-6-luna`, against a no-model baseline. The cheapest arm that
   passes ships.
2. **Domain lists:** seeded for the curated brands, regional sites
   included, and grown by PR. No Desk form and no automatic additions.
3. **Schema:** the four tables in PR 1 and the clicks table in PR 2. The
   `source_url` drop is a later contract step, asked again then. The log
   and codes are KEPT.
4. **Privacy text:** the wording under #1680 above. The counts are kept
   until the account is deleted.
5. **Merging** (#392) comes after public.
6. **Region** decides neither the kept nor the shown link.
7. **A typed save** may ask the model, with a 3 s cap.
8. **A one-gender regional page** is read for the product it matched.

## Owner's calls (2026-12-11)

9. **A page is applied only when it agrees with the product.** A page
   agrees when a code on it is already mapped to the product, or its
   cleaned name is near the product's name, by rule 3's nearness. A page
   that does not agree changes no name, fact or code: its link is
   recorded as read but not the product's, and the product reads from
   its next link. Every rename is logged with its old and new name, and
   a name that holds a listed phrase is never taken.
10. **Codes need the names to agree; a brand page's code replaces
    another page's.** A code is mapped to a product only when the page's
    cleaned name is near the product's, or the read was matched to that
    product. Rule 1 answers only for an active product whose name is
    near the page's; otherwise the names decide, and the log names the
    coded product. A mapping from the brand's own page replaces one from
    another page, and never the other way.
11. **Migration 0012 is amended in place** (D-139): unmerged and
    undeployed, it gains `product_codes.source`.

## Open questions

None.

## Built: PR 1 (#1678), where it diverged from the plan

**Links and their two jobs (§2, §3).**

- **A finished read is applied only from the product's `reads` page**
  (`isReadsPick`). A retailer's read never overwrites what the brand's own
  page said; the save asks for the product's own read instead.
- **`reads` takes a brand link not known to fail**, whether never read or
  last read OK, ahead of a retailer's link read OK. This is a guess against
  §3, approved by the coordinator: under the table as written, an unread
  brand link could never become the pick, so §3's re-read had no path.
  `shows` still needs a brand link read OK.
- **`source_url` stays on the pick** and moves as a brand link arrives.
  F's spec source (`getProductForDetail`) is the newest snapshot a rung
  read, so between the save and the brand page's read, F still names the
  retailer whose facts it shows (the coordinator's condition).
- **The re-read is `requestReread`.** A save naming a page the product has
  never read claims a `done` product back to `pending` once, while that
  link has no read. It counts against the hour's fetch and model limits,
  and a save's also against the runner's (below). A failed fetch records
  `read_ok` false, and the pick moves back.
- **A brand's list covers its subdomains.** `brandOfDomain` takes the
  nearest listed domain, so `eu.brand.com` is the brand's.
- **Availability** comes from the JSON-LD and Shopify offers and is
  recorded on the link each read came from. `shows`' "in stock" means
  "not out of stock".
- **A denied landing drops that one link**, sets the status to `none`,
  and the pick moves to the next link.
- **Link writes take a `ProductRef`** (`{ id, brandId }`): every write
  recomputes the pick and keeps `source_url` in step.
- **A Desk link correction pins its link**, as a guess the coordinator
  approved. The pin goes in the same batch as the value, under the
  correction's `stillWaited` condition; the newest pin wins, and a pin is
  kept past the link cap. Removing a pin today takes another correction.

**Matching (§5, §6).**

- **A read never creates a brand.** `matchPage` takes the brand from the
  landed page's domain on a brand's list, or else from an existing brand
  of the page's name.
- **A save that creates** does so under the cleaned name (`resolveProduct`),
  and maps no codes, because a save carries none.
- **The brand's own page names the product** (`takeBrandName`, §3) unless
  a person corrected the name on the Desk. When another product of the
  brand already has that name, nothing is renamed, and a
  `product_match_decisions` row with the rule `name_taken` records both
  ids for #392 (the coordinator's ruling).
- **`cleanName` keeps a gender that leads as its own segment**, in front:
  "Men's | ASICS Novablast 3" becomes "Men's Novablast 3". The eval found
  Fleet Feet's titles cut down to "Men's".
- **The Open Graph rung gives way to the page's `<title>`** when the
  `og:title` shares no word with it or with the address. Running
  Warehouse's `og:title` is "Contact us via LiveChat!" on every product
  page. A deploy step lists rows already named that way
  (`docs/launch/deployment-plan/364-product-links.md`).
- **The name guide is unchanged.** §6's new wording ("as its brand names
  it") scored lower on design 318's corpus: 20.0 and then, with "keep a
  gender word", 21.0, against 22.0 for the old guide on the same pages.
  It fails its bar, so the guide still asks for the name "as the page
  titles it", and `cleanName` removes the shop's frame.
- **An edition or print is the same product** as the plain one, like a
  colourway (owner, 2026-12-10). The eval's labels follow this ruling.

**The eval (`eval/results-364.md`).**

- **No arm passed, twice, so the switch stays off.** The first run showed the reads were the bottleneck, and the two read fixes above came out of it. The re-run used the cached pages.
- **What the re-run showed:**
  - Rule 2 made no wrong match.
  - NEAR kept 28 of 32 true matches.
  - Both models still made wrong matches at their top confidence: Decisions at 1.000, chat at 0.99.
  - Most of those wrong matches were a women's page matched to a product the brand names without a gender. The owner ruled such cuts different products (2026-12-10, #1757).
- **The match set** gained a `match-edition` kind under the editions ruling.
- **The Decisions adapter stays in `eval/arms/`.** No arm won, so nothing moved to `enrichment/model/`.

**The second-model review (`review:codex --astra`).** It found 15 issues, 4 of them P1, and all are fixed. The ones that change the design:

- **An unconfirmed paste changes no shared product.** `matchPage` only logs its decision and names the read's product, so F fills from the catalogue. The confirmed save adds the link, maps the trusted codes and records the read.
- **The landing is kept** (`link_reads.landed_url`). A resumed read, or a read applied on a save, is judged on where it landed. A row from before this column counts as not the brand's page: GTINs only, and no rename.
- **A Desk name correction locks the name on the product** (`products.name_corrected_at`), not on the filer's correction row, which account deletion purges (owner, 2026-12-10). Migration 0012 backfills the column from today's applied corrections.
- **The consumer's order.** The consumer renames, records the read and maps codes before the write that marks the product `done`, so a failure is redone on redelivery. A brand page that arrives while a retailer's read is in flight is read afterwards (`rereadIfOwed`).
- **`followReads` writes the pick only if the links are unchanged** since it read them. The later write runs its own `followReads`.
- **Rule 2 and the shared-row count also look up the name as given**, so a legacy product stored under its uncleaned name is still found.
- **`cleanName` never drops a gender.** A trailing gender segment moves to the front.

**After the review.**

- **A brand page is re-read on a save only within the runner's count.**
  The save asks whether a re-read is owed without claiming
  (`isRereadOwed`), then counts the runner as for any enrichment request,
  then claims and sends. A save that owes none spends no count. The
  consumer's follow-up (`rereadIfOwed`) has no runner and is not counted.
- **Migration 0012 marks the backfilled link of a done product read:**
  `last_read_at` is the product's newest snapshot, or its creation where
  it kept none. `read_ok` stays unknown.
- **The backfill's `domain` is `domainOf`'s.** A link gets a row only when
  it is https and its authority is letters, digits, dots and hyphens, with
  a port of digits, no `xn--` label and a last label that starts with a
  letter. Any other link, a backslash or an `@` in the authority among
  them, gets no row.
- **`brandOfDomain` looks a host up by its last six labels**
  (`BRAND_DOMAIN_LABELS`): the longest curated domain has three.
- **A read is applied by the consumer only to a product a save named.**
  The product the page matched is named on the read for F's fill and is
  applied when a save names it with the link. A redelivery takes the
  read's product for the match's when this claim's match decision named
  it.
- **A save logs one match decision a garment** (`saveDecisionId`). The
  decision id is the SHA-256 hex of `save-edit:<runner>:<garment>` for an
  edit, a naming or a confirmation's link, and of
  `save-create:<runner>:<idempotency key>` for a create or a draft's add.
  Every rule is still logged.
- **The name a product is made under passes the phrase check**
  (`isListedProductName`): the name as typed and its `cleanName` form. A
  save where either is listed keeps the garment as typed and makes no
  shared product, as a listed typed name does.

**The owner's rules of 2026-12-11 (calls 9 to 11).**

- **One check, `pageAgreement`**, before the consumer's rename, link read
  and write-back, and before a save applies a pasted link's read
  (`applyReadTo`). Nearness is rule 3's: `isNear`, more than `NEAR` of
  the shorter name's words shared, between the page's `cleanName` and the
  product's name.
- **A page that does not agree** records its link with `read_ok` false.
  In the consumer the product goes back to `done`; a save's apply answers
  `apart`, and asks for no other read. A Desk re-read of such a page
  applies nothing and leaves the status.
- **A rename** writes a `renamed` decision, with `oldName` and `newName`
  in its facts, in the batch that renames and held to the same condition.
- **A listed brand-page name** (`isListedProductName`) renames nothing.
- **Rule 1** logs the coded product as `codeProduct` in the decision's
  facts when it falls through.
- **`product_codes.source`** is `brand` or `other`. A `brand` mapping
  replaces an `other` one (`onConflictDoUpdate` with a `setWhere`), and
  between mappings of one source the first stands.

**Shape.**

- `products/links/` and `products/matching/` are sub-modules.
- The products parent door is pinned at 15 in
  `test/architecture/module-shape.json`, which records the first split.
- Seven fallow grants (owner, 2026-12-10) cover reads that match feed,
  runs, onboarding, safety and invites reads in drizzle's query shape only.
  The PR body lists them.

## Built: PR 2 (#1680), where it diverged from the plan

- **The route's work lives in `closet/out/`**, a closet sub-module, not
  in products. A `g_` ref names a garment, and what opens is the garment's
  own link after closet's `allowedLinksOf`, the read every surface that
  prints the link asks. So a link that does not parse, is not https, is
  the app's own, or is denied as typed or as landed is not served, and
  the route opens only what a page printed. The count (`linkOpenPoint`,
  `isCountedOpen`) is in `products/links/`.
- **Who may open it is one read:** the garment is the viewer's, or it is
  on a kit they may open by the kit's own rule (`entryVisibleTo`, or
  `worldVisibleEntry` signed out). It seeks the kits a garment is on by
  `entry_items_item`, the index #1872 added in migration 0013, so this
  PR's migration, 0014, holds only `product_link_clicks`.
- **`ProductLink` takes the garment's id** (`garmentId`) and builds the
  `/out/g_<id>` href itself. It still prints the stored link's domain.
- **The count runs under `waitUntil`** and a failed count goes to
  Sentry. `cache-control: no-store` is on the 404 as well as the 302.

### Changed after the security review (2026-12-13)

- **Only from our own pages.** `/out` redirects, and counts, only when
  `Sec-Fetch-Site` is `same-origin` or absent (`isSameOriginRequest`,
  `lib/fetch-site.ts`). `none` (a typed or pasted address), `same-site`
  and `cross-site` get the same bodiless `no-store` 404 as any refusal,
  so a copied link opens nothing and counts nothing (owner: a plain 404,
  no interstitial page).
- **The printed domain rides on the href.** `ProductLink` writes
  `/out/g_<id>?d=<domain>`, the domain it prints beside the link
  (`linkDomainOf`, without `www.`). `/out` answers 404 when the stored
  link's domain is not `d`, so the route opens a link only where the
  page said it goes.
- **The count leaves core D1 at request time.** `/out` writes one point
  to the `LINK_OPENS` binding's `dialed_link_opens` dataset, under
  `waitUntil`: `indexes: [productId]`, `blobs: [garmentId, productId]`,
  and the time Analytics Engine stamps on it. Never the owner, the
  viewer, an IP address, a user agent, a referrer or the URL (owner,
  2026-12-13, option a). A failed write is reported to Sentry and the
  redirect stands.
- **A daily rollup writes `product_link_clicks`**
  (`products/links/opens-rollup.ts`), on the digest's 12:00 UTC firing,
  over the speed rollup's `ANALYTICS_SQL_TOKEN` (no new secret, no new
  cron). For each of the three UTC days before today it reads the day's
  opens per garment and product (weighted by `_sample_interval`, a
  10-second timeout, the answer parsed by zod), then in one batch deletes
  that day's rows and inserts, for each garment, its opens under the
  runner whose garment it is now. Rebuilding a day sets its counts, so a
  re-run changes nothing. A day it could not read, or an unset account or
  token, is a `link-opens` line in the daily digest, and the next firing
  reads the day again. It reads at most the 500 most opened garments a
  day: each is a statement in the batch, and D1 runs at most 1,000
  queries in one invocation, which the firing's other checks share. A day
  that reaches the cut says so in the digest. The day loop is the speed
  rollup's, now shared (`lib/sql/analytics-days.ts`).
- **The cost, accepted (owner, 2026-12-13):** the rollup joins
  `wardrobe_items`, so opens of a garment deleted, or purged with its
  runner, before its day is rolled up are lost. This also holds a click
  row to its owner still existing. Analytics Engine keeps points about
  three months; the rollup reads only the last three days, so a day the
  rollup missed for longer than that is not recounted. The privacy text
  is unchanged: the count is still per product, day and runner, and
  nothing about who opened it is kept.
- **Public kit.** A public piece carries `link: { url, garmentId }` only
  when it has a link, so a garment id is never sent to a public page
  without the link it opens.
- **What `/out` inherits is tested** at the route: a link refused for
  where it lands, a kit held for review, a banned or leaving author, and
  a viewer who reported the kit each answer 404.
- **A flaky service test, fixed (#1875).** A test brand named
  `Brand <ULID>` could read as a listed word between the ULID's digits
  about one run in 500, and a listed name makes no shared product. The
  products tests that save or rename under a brand now name it with
  digits only (`test/products/unique-brand.ts`).
