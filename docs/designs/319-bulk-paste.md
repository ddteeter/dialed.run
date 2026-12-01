# Design: 319 bulk paste into draft pieces

> Wave 24, lane 24b. #1421. Ships after 24a (#1420, design 318), whose
> link read and confirm form the drafts reuse. UI waits on Design 390.

## Problem

Seeding a closet one piece at a time is the slowest part of starting out.
A runner pastes several product links at once, one per line; each becomes
a draft piece, filled from its link where the read can, with its category
from the read's hint. They review the drafts, confirm or fix each, and save.

## Approach

**A sub-module, `src/modules/closet/drafts/`** with its own `index.ts`: it
has its own table and vocabulary (a draft, a read state), and the closet
already holds several concerns.

- `lines.ts` (pure): pasted text → links. Lines are trimmed, blank lines
  skipped, each line parsed as an `http(s)` URL through zod, duplicates
  collapsed on the normalized URL. A line that is not a link is handed back
  as such, never drafted.
- `service.ts`: `pasteDrafts`, `listDrafts`, `saveDraft`, `discardDraft`.
- Server functions in `closet/functions.ts` (line-disjoint from 24a), each
  with a `verification-class` row; the route passes them down as props.
- Route `src/routes/closet/drafts.tsx`, lazy, so the entry chunk (at 278.7
  of 280 KB) does not grow.

**One read per line, 24a's.** `pasteDrafts` calls 24a's link read for each
new line (seam below). A catalogue hit fills the draft at once; a miss makes
24a's URL-keyed product and asks the ladder, counted against the runner's
50 reads a day (`canSpendRunnerRequest`). Past that count, or for a denied
link, the read is not asked: the draft is **unread** and filled by hand. A
read never fails the paste (law 5).

**A draft stores only what nothing else knows** (derive, don't mirror):
`closet_drafts(id, user_id, source_url, product_id null, unread_reason
null, created_at)`, UNIQUE `(user_id, source_url)`. The fill, the category
hint and pending-or-filled are read from the product row when the list
loads, through 24a's product-to-form mapping, so a draft and F's form
cannot fill differently. The runner's edits live in the form until save.

**The caps** (proposals, asked of the owner):

- **20 links a paste.** Past 20, the first 20 are drafted and the rest
  stay in the box, said so, for the next paste.
- **50 open drafts a runner**, the same as a day's reads. A paste that
  would go past takes the room left and says so. This bounds the table
  without an expiry cron.
- Re-pasting a link already drafted makes nothing new (the UNIQUE index is
  the paste's idempotency, law 8b).

**Save** is closet's existing create path with the draft's id as its
`idempotencyKey`, then the draft is deleted. A retry after a save whose
delete failed returns the same piece and deletes the draft (law 1).

**Account deletion and export.** The drafts go in `deleteCloset`'s batch
(`account/purge/purge.ts`), and the export lists them. Both files are
account's: asked of the coordinator.

**Polling.** While any draft is pending, the list refetches its fill (the
polling-fragment case for TanStack Query, as in 24a's form).

## Contract touches

- Schema changes needed: **one new table**, `closet_drafts`, core
  migration **0004** (`add_closet_drafts`). Additive: proceeds under
  `.claude/rules/schema.md`, said so in the PR.
- New route files: `src/routes/closet/drafts.tsx`.
- New bindings/queues/crons: **none**.
- Screens: Design 390's bulk paste (#1422), which also rules whether it
  lives on the closet's add, P2.5, or both. Until it lands any UI is a
  marked guess; P2.5 files only if 390 puts it there.

## Seam with 24a (proposed to 24a, 2026-12-01)

1. A link read: `(db, url, userId, report) → { productId | null, state:
filled | pending | unread, reason? }`, never throws, counted as today.
2. A product's starting form values and category hint, shared by F's
   polling fill and each draft.
3. The confirm form takes `initial`, a `pending` flag and its save as props.

## Test plan

- worker, `test/closet/drafts-lines.test.ts`: blank, padded, non-link,
  `javascript:`, duplicate (normalized) and over-cap lines.
- worker, `test/closet/drafts.test.ts`: a paste drafts each link once; a
  re-paste makes nothing; open-drafts room; over the read count is unread
  with no read asked; a read that throws leaves an unread draft; list reads
  fill and category from the product; save creates once under a retry and
  deletes the draft; discard and save refuse another runner's draft.
- worker: purge deletes a runner's drafts (with account's owner's say).
- `verification-class` rows for the four server functions.
- dom: the paste box's counts and the drafts list states (filled, pending,
  unread), once 390 lands.
- e2e: extend the closet journey with one paste → review → save, because
  the polling fill crosses the queue and only a served app shows it.

## Issues

- Closes: #1421.
- Opens: anything deferred (e.g. re-reading an unread draft later).

## Open questions

- The two caps and past-the-cap behaviour: owner's call (asked).
- Guess, open to veto: a line that is not a link is shown back, not drafted.
- Where bulk paste lives: Design 390.
