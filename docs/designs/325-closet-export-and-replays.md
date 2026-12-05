# Design: 325 closet export and replays

> Wave 25, lane 25d. Three PRs. PR 1 (#1442, #1211, #1212; merged as
> #1499) builds on 24b's bulk paste (#1421, design 319). PR 2 (#1407,
> `createItemFn` of #1409) builds on 25c's `ops/create-keys` (design 324,
> #1500). PR 3 (the rest of #1409) follows 25c's PR B (#1408).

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

- Schema changes: **none**. PR 2 adds `idempotency_keys.kind` values,
  a TS enum with no CHECK (design 324), so no migration.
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

## PR 2 (#1407, #1409's `createItemFn`) and PR 3 (the rest of #1409)

On 25c's `ops/create-keys` (design 324): a create's key goes in
`idempotency_keys` (new `kind`s, a TS enum: no SQL), written first in the
create's batch, `guarded`, so it outlives what it made. A repeat answers
as the first did and writes nothing. An update carries what the screen
saw and lands `WHERE <field> = <seen>`, refused with
`changedSinceLoaded()` and re-read through `whileFresh`.

| press                  | input carries                                                       | held to                                          |
| ---------------------- | ------------------------------------------------------------------- | ------------------------------------------------ |
| Add a piece (F)        | `idempotencyKey`, now required (kind `garment`)                     | key row; tombstone                               |
| Add a draft (24b)      | the draft's id, as today, as the key                                | key row (kind `garment`)                         |
| Tap list (O3)          | `idempotencyKey` (kind `garment`, one per piece: `<key>:<tap key>`) | key row per piece                                |
| Paste links            | `idempotencyKey` (kind `paste`)                                     | key row; a repeat drafts nothing                 |
| Upload a garment photo | `idempotencyKey` (kind `garment_photo`, target the version)         | key row; a late copy stores nothing              |
| Remove a garment photo | `photoKey` as shown (`photoRemovalInput`)                           | `wardrobe_items.photo_key = <seen>`; gone = done |
| Name a piece (P2.5)    | `shown`: the brand and name the page showed                         | both columns `IS <shown>`                        |
| File a correction      | `idempotencyKey` (kind `correction`)                                | key row, not the waiting row's column            |
| Manual run             | `idempotencyKey`, now required (kind `run`)                         | key row; tombstone                               |
| Upload a run file      | `idempotencyKey` (kind `run_file`)                                  | key row; tombstone                               |
| Import from Garmin     | `idempotencyKey` (kind `garmin_run`)                                | key row; tombstone                               |
| Delete account         | `idempotencyKey` (kind `deletion`)                                  | key row; after Keep, a late copy is refused      |

- **Old keys.** Each table keeps its own key column and UNIQUE index
  and still writes it, so a late copy of a create made before the deploy
  is still caught while its row stands. Each delete keeps the row's key
  in the same batch (as `photoKeyKept` does), so it outlives the row
  without a backfill. No migration (coordinator, 2026-12-03). The keep
  functions sit in `ops/create-keys`, which owns `idempotency_keys`, so
  `eslint/table-owners.ts` is untouched; if the lint disagrees, stop and
  ask.
- **A repeat whose target is gone** (the piece deleted, the run deleted):
  refused with `changedSinceLoaded()`. A retry the runner sees came back
  from a page that is now out of date.
- **Required keys.** F's add and the manual run already send a key
  (tests pin that each form mints one on mount and resends it). A press
  that newly takes one (tap list, paste, garment photo) from a tab open
  across the deploy sends none and is refused at the parse; a reload
  mints one (as designs 322 and 324).
- **Split** (coordinator, 2026-12-03): PR 2 is closet, products and
  `createItemFn`. PR 3, after 25c's PR B (#1408): `requestDeletionFn`
  and the runs rows; #1409 stays open until PR 3.

### As built (PR 2)

- **Where each key is minted.** F's add holds one in `AddPiece`, never
  rotated: a save leaves the page, and a second press before it has
  gone answers the piece the first made. The paste box rotates after a
  paste lands, since the box then takes the next. A photo's key is one
  a picked file (`useKeyPerFile`, `src/ui`), so Try again resends it and
  a file picked after a refusal, which uploads at once, has its own;
  garment detail's Replace sends one too, as F's upload does.
- **What a repeat answers.** A paste answers the count the first
  drafted (its key's target) and the lines that stay in the box as they
  stand now. A photo answers the version the first stored. A correction
  answers nothing, as before.
- **Remove photo** sends `storedPhotoOf(item).photoKey` (the edit form's
  `photo.stored`, garment detail's well) as `photoRemovalInput`. The
  removal's clear is `guarded`; a miss reads the piece again: no photo
  is a Remove done, anything else `changedSinceLoaded()`. Garment detail
  re-reads the page on that refusal (`whileFresh`); F keeps its fields,
  and its band says why.
- **Naming** sends `shown` from the offer, and each answer carries the
  piece's new brand and name, so a brand-only piece's next naming holds
  what the page shows. A piece that no longer reads as shown is
  answered when it already holds this press's name (compared through
  `normalizeIdentity`, since a link may spell the brand as the
  catalogue does), and refused otherwise, before it resolves any
  product; the write itself is held to `shown`, so a rename between the
  read and the write is caught too, and every held write's answer is
  that same comparison on the piece read after it.
- **Before anything shared.** An Add answers its key before the product
  is resolved (`createItemWithProduct`), so a late copy of a deleted
  piece's Add publishes no brand or product; a draft whose key already
  made a piece lets go of the draft first, so a piece deleted since does
  not stop "Add filled pieces" on it every time.
- **Kept keys.** A refile keeps the waiting correction's first key on its
  row (a key from before the deploy has no row of its own); F's Remove
  keeps the photo key shown when it was pressed, not the one the page
  reads at the save, and keeps none when it only let go of a held
  photo, so a stored photo the page reads after that is shown and kept.
- **The closet's order.** `listItems` orders by rowid, the order pieces
  were added. It had no ORDER BY, and with the tap list's pieces keyed
  `<key>:<slug>` the planner read the key index, so the closet and P2.5
  listed them alphabetically.
- **Left open** (second-model review): a paste's count of what it asked
  for (#1502), an allowance spent before the key is claimed (#1503), and
  naming's value hold across a restore (#1504).
- **Internal callers.** `uploadItemPhoto`'s key, `removeItemPhoto`'s
  `shown` and `nameItem`'s `shown` stay optional for the tests and
  sweeps that call them directly; every server function parses them as
  required.
- **The replay check** now reads a sub-module's own `inputs.ts`
  (closet's drafts) and closet's `inputs.ts` for the named validator
  `garmentPhotoFrom` (`test/architecture/verification-class.test.ts`).

### PR 3 (the rest of #1409), on #1510

- **Delete account** takes an `idempotencyKey` (kind `deletion`),
  minted when the sheet mounts and merged into the press, so the shared
  `accountDeletionInput` the sheet validates stays as it is; the server
  parses it extended with the key. The key is answered after the
  password check, so every press still proves the password. Its target
  is the request's `purgeAfter`: a repeat is answered with that date
  while the pending deletion still has it, and refused
  (`changedSinceLoaded()`) once it was kept, or kept and asked for
  again, so a late copy after Keep schedules nothing.
- **Manual run** requires its key (kind `run`, target the run); the
  form already sends one. **A run file and a Garmin import** share one
  kind, `run_import` (target the import): both make their row through
  `startImport`, whose `imports.idempotency_key` is already one key
  space, so two kinds would split a space the table holds as one. A
  copy that loses the race takes its R2 object back, as a failed
  insert does. A Garmin activity already imported still answers first,
  so two presses for one activity import it once.
- **Keep on delete.** `deleteRuns` keeps the keys of the named runs and
  of their uploads (`runKeysKept` in `ops/create-keys`, one call that
  returns both inserts) in the batch that deletes them. **Never on the
  purge path**: `deleteRuns(…, "all")` and `deleteRunsThrough` keep
  nothing, by construction rather than by the purge's order, since the
  purge forgets the runner and no key row naming them may survive it
  (coordinator, 2026-12-03; tested).
- **As built.** The read a repeat answers through moved into
  `ops/create-keys` as `answeredRow` and `keyedRow`, which the closet,
  manual runs and imports share, and the garment's keep is the same
  `rowKeysKept` the runs' is; the commit gate named the three copies.
  The upload's key is parsed through a named `importUploadFields`, so
  the verification-class table can name it. The purge test seeds its
  runs and an import with keys on their rows and finds no key row left;
  as the purge deletes runs before it deletes key rows, that holds
  either way, and the skip itself is held by `run-replays.test.ts`'s
  `deleteRuns(…, "all")` and `deleteRunsThrough` tests.

## Issues

- Closes (PR 1): #1442, #1211, #1212. (PR 2): #1407. (PR 3): #1409.
- Opens: #1502, #1503, #1504 (PR 2).

## Open questions

None for PR 1.
