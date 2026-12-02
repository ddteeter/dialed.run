# Design: 318 Link-first closet add

## Problem

F asks the runner to type every field even when a product link could fill
most of them (#1420). Enrichment runs only after the save, keyed on a brand
and name the runner already typed, so the form never shows a filled field.
This lane makes the link come first: a catalogue hit fills F at once, and a
miss starts a read whose fields arrive while the runner keeps editing. The
save never waits on the read, and what the runner types stays the floor.

## Approach

**A read is not a product.** A product is a shared row keyed on normalized
brand and name (D-26), and nothing is known about either before the read.
So the read gets its own row, `link_reads`, one per normalized URL:

| column                                 | holds                                                   |
| -------------------------------------- | ------------------------------------------------------- |
| `id`, `url_key` (unique), `url`        | the link, normalized as `productLinkSchema` stores it   |
| `status`                               | `pending` / `done` / `failed`                           |
| `extracted`, `rung`, `snapshot_r2_key` | what the ladder found, and the page it read             |
| `product_id` (null)                    | set when a save names the product, or a product owns it |
| `claimed_at`, `created_at`, `tries`    | the deadline's start, the sweep's grace, the tries made |

No user id: the runner's count lives in `rate_limits`, as today, so the
row is the shop's page and nothing of the runner's, and the purge has
nothing to do here.

1. **Paste** → `readProductLink(db, url, userId, report)` in `enrichment`
   (never throws, law 5). A row with a `product_id` is a **catalogue hit**:
   F fills from the product row (corrections and edits included). A `done`
   row fills from its extraction. Otherwise the row is claimed `pending`,
   counted against the runner's 50 a day (`spend-limit.ts`), and a new
   queue variant `{ type: "read-link", readId }` is sent (law 9: added,
   never repurposed). Over the count, or a denied link: `unread`, and F
   stays hand-entry.
2. **The consumer** reads a link exactly as it reads a product today (the
   same fetch ladder, proxy, model and spend counts), writing `extracted`
   to the read row instead of a product. The hourly sweep re-drives
   `pending` past its grace, as it does products.
3. **F polls** the read by id (TanStack Query, the allowed case) and fills
   only fields the runner has not touched.
4. **Save** resolves the product as today (`withResolvedProduct`). If the
   link has a `done` read, its extraction is applied to that product
   (`applyExtraction`, whose ledger keeps every typed field) and its
   snapshot attached; the read row takes the `product_id`. No second fetch
   and no second count. A read still pending at save time gets the product
   id too, and the consumer applies to it if it lands inside the deadline.
5. **The deadline** (390.3, coordinator-24's reading): two minutes from the
   claim, end to end (`READ_DEADLINE_S`). Inside it the queue's retries and
   the sweep run as usual. Past it the read is a miss for the piece: its
   tile drops [READING] and nothing it finds is applied to that product.
   A late answer still lands on the shared row and serves the next paste
   of that link as a hit.

**Not a late fill:** a linked piece shows its product's facts live in its
blanks (`mergeWithProductDefaults`, D-27's shared product). When another
runner later saves the same link, the finished read is applied to the
product and the first piece's blanks show it. That is the shared product,
not this read. 5. **Existing products** are catalogue hits from the start: the migration
seeds a `done` row for every `products.source_url`.

**What the form fills** is one pure mapping, `fillFrom(product | extracted)`, under
`startingValuesFor` and `startingValuesForMany` (state `filled`,
`pending` or `missed`, given `now`), shared by F and 24b's drafts. **The confirm screen** is a
component fed by that shape, taking its save as a prop.

**Type and layer** join `extractedProductSchema` as optional enums read
from `garmentTypesByCategory` and `garmentLayers`, asked of the model,
applied like the other attributes, and offered as F's defaults.

## Contract touches

- Schema: one core migration, both additive, **approved by the owner
  2026-12-01**: the `link_reads` table, and `products.layer` (nullable
  enum), as core `0006` (coordinator-24, law 11).
- `extractedProductSchema`: `type`, `layer` (optional). Queue: one variant.
- Bindings: none, unless the eval picks Clairic (an AI binding: owner).
- Routes: none new. Screen: F, as Design 390 rules it (#1422, Round 66
  390.1–390.3): the link leads; all fields open at once; a filled field is
  tagged FROM LINK until edited; size, colour and visibility never fill;
  save is live throughout; a piece saved mid-read keeps filling and its
  tile reads [READING]; a miss is one band, and the form stops waiting at
  two minutes.

## Test plan

- `readProductLink`: hit, done read, miss claims and sends once, over the
  count, denied link, a D1 failure answers `unread` (workers pool).
- Consumer: a `read-link` job writes the read, not a product; redelivery
  fetches once (workers pool).
- Save: a done read applies to the named product and keeps typed fields;
  a pending read is applied when it lands (workers pool).
- `fillFrom` and the deadline (unit); F fills untouched fields only (ui).
- The journey: paste, watch fields fill, edit one, save (e2e, extends the
  closet add journey).

## Issues

- Closes: #1420.

## Decided (owner, 2026-12-01)

1. A read is a `link_reads` row, not a URL-keyed product.
2. `products.layer` is a column, applied like weight and fabric.
3. An unconfirmed runner's miss starts a read, counted in the same 50 a
   day: a read makes no product, and new runners seed their closet before
   they confirm.

## Open questions

- The model pick: the four-arm eval, reported to coordinator-24, whose
  D-row amends D-32.
