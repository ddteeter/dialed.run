# Design: 325 closet export and replays

> Wave 25, lane 25d. Two PRs. PR 1 (#1442, #1211, #1212) builds on 24b's
> bulk paste (#1421, design 319). PR 2 (#1407, #1409) builds on 25c's
> `ops/create-keys` (design 324) and starts once 25c's PR A merges; its
> section below is filled in then.

## Problem

A runner's export leaves out the links they pasted and have not added yet
(#1442). Naming a garment in onboarding with a brand the catalogue cannot
take spends the runner's count and then fails (#1211). A proxy key that
arrives empty counts as set, so a refused page spends proxy calls on a
call that cannot succeed (#1212).

## Approach (PR 1)

- **#1442.** `exportData` (`account/export-build/export.ts`) reads each
  open draft's `url` and `createdAt` in its batch, oldest first
  (`closet_drafts_user_created` covers it). `export-sheets.ts` gains a
  `draftsSheet`, after `garmentsSheet`: `drafts.csv`, columns `url` and
  `pasted_at` (owner, 2026-12-02, on #1442: "links you pasted that are not
  in your closet yet."; "the product page you pasted."; "when you pasted
  it (UTC)."). `export-files.ts` builds its rows (time written out) and
  adds it to the CSV list and the README. Only the link and its date: a
  draft's fill and state are derived from its read (design 319), so they
  are not the runner's data. The headers say seven sheets. Reading a
  closet table needs no `table-owners` entry.
- **#1211.** `nameItem` (`closet/product-link.ts`) saves as typed when
  `isCatalogueName(brand, name)` fails, beside its listed-word and
  unconfirmed checks, as the save (`service.ts`) and the confirmation's
  link (`isLinkable`) already do.
- **#1212.** `fetch-page.ts`'s `refused` treats an empty `proxyApiKey` as
  none, as `extractionModelFor` treats an empty model key. Fixing it at
  the one test covers both consumers (`enrichment/consume.ts`,
  `link-reads/consume.ts`).

## Contract touches

- Schema changes: **none** (PR 1). PR 2 may need core 0010 for a
  backfill: asked of the coordinator before generating.
- New route files: none. New bindings/queues/crons: **none**.
- Screens: none changed. The export ZIP gains `drafts.csv`.

## Test plan (PR 1, all vitest `worker`)

- `test/account/export.test.ts`: the main export test seeds a draft for
  the runner and one for the stranger and reads `drafts.csv` back (the
  runner's link and its time, nobody else's); the README test and the
  empty-account test take the new sheet.
- `test/closet/shared-rows.test.ts`, "a name the catalogue cannot take":
  "names a garment whose brand normalizes to nothing as typed, with no
  count" (`nameItem`, confirmed runner, brand "!!").
- `test/enrichment/fetch-page.test.ts`: "fails on a refusal with an empty
  key, which is how an unset secret arrives, and asks nobody else".

## PR 2 (#1407, #1409)

Filled in when 25c's PR A merges: the create replays on 25c's
`keyedTarget`/`keyRow`, the ControlRefusal "This changed since the page
loaded." (designs 321, 324), and `requestDeletionFn` and the runs rows
after 25c's PR B (#1408).

## Issues

- Closes (PR 1): #1442, #1211, #1212. (PR 2): #1407, #1409.
- Opens: none yet.

## Open questions

None for PR 1.
