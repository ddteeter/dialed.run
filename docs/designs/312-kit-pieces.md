# Design: 312 kit picker and pieces

## Problem

Round 65 ruled three kit-picker items. On A2, a picked piece that the feels-like
filter would hide now gets its own row with a label (376, #1305), and a
"+ CATEGORY" chip that holds picks now says so (377, #1306). The third item is
the largest: once a kit is logged, the runner cannot change its pieces. The only
fix today is to delete the entry and attach the kit again (380, #1258; the
owner approved the words on 2026-11-30).

## Approach

**A2 (`feed/attach/components/KitPicker.tsx`).**

- Each row group splits into two parts. The tiles that match come first. After
  them, the pieces that are picked (or were pressed on this page) but fall
  outside feels-like get their own tile row, under one MONO.xs label in ink-2:
  `Picked · outside feels 36°`. That row only exists while the filter is on.
- A chip with picks in it changes in three ways: it is pressed (chalk), it reads
  `+ Gloves · 1 picked`, and its accessible name becomes
  `Gloves, 3 pieces, 1 picked`. It is not a toggle, so it gets no `aria-pressed`.

**Change pieces (#1258).**

- **Server: `feed/attach/pieces.ts`.** This is a new file in `attach`,
  because the screen is A2 and attach's server code already imports
  `entries`. Its added rows reuse `entries`' `kitRowsOf`, which now takes an
  extra condition. That is the only change to `entries.ts`, which #1395 is
  also changing.
  - `piecesContext(userId, entryId)` returns the entry's run conditions, the
    picker groups, the entry's pieces and their flags, and the audience.
  - `changePieces({userId, entryId, itemIds}, purge)` checks on the primary
    that the runner owns the entry, then works out the difference between the
    old and new pieces. One batch deletes the rows that were removed and inserts
    the added ones with no flag. The insert is held to the entry and the
    garment still being there, so nothing is written for either if it has gone.
    Verdict, tags and effort are left alone. A replay with the same list
    changes nothing. A new piece must be the runner's own and not retired; a
    retired piece already on the kit may stay. At least one piece is required
    (`kitChoice`).
- **Recount.** Worn counts, the conditions consensus and "worn by N" are
  all computed from `outfit_entry_items` when they are read, and
  `run_conditions` holds no pieces, so nothing stored needs recounting.
  A PUBLIC kit's cache tags are purged, as `submitVerdict` does.
- **Server functions.** `piecesContextQuery` and `changePiecesAction` in
  `feed/functions.ts`, with input schemas in `feed/inputs.ts`. Both are
  `unconfirmed` in the verification-class test, the same class as
  `submitVerdictAction`.
- **Route.** `src/routes/feed/pieces.$entryId.tsx`, titled "Change pieces". It
  pushes `?pick=` as attach does.
- **Component.** `feed/attach/components/ChangePieces.tsx` reuses
  `KitList`, `KitSheet` and `KitPage`. `KitChooser` moves out of
  `AttachKit.tsx` into `KitPicker.tsx` so both screens can share it. The page
  has a back link to the entry, the title, A2's filter and picker with the
  entry's pieces pressed, and the save bar.
- **The save bar.** It names each removed piece that has a flag ("Winter tights
  comes off, and its TOO MUCH flag with it."). On a shared entry (`runners` or
  `world`) it adds "This run is on the feed, so runners see the new pieces."
  Then comes `Save pieces` (CHALK_PILL) and Cancel. With nothing to say, it is
  `Save pieces` alone.
- **Saving.** On success the page goes to the entry with `?saved=1`. The entry
  then shows "Pieces saved." at the foot of its list and in the status region.
- **EntryDetail.** The owner sees `Change pieces` (QUIET_PILL) at the foot of
  the kit list.

## Contract touches

- Schema changes needed: **none**.
- New route files: `src/routes/feed/pieces.$entryId.tsx`.
- New bindings/queues/crons: **none**.
- Screens: A2, A2b, D. The design-delta is `docs/design-deltas/312-kit-pieces.md`.

## Test plan

- worker `test/feed/change-pieces.test.ts`, which checks that:
  - removed pieces lose their row and their flag, and added pieces have no flag;
  - verdict, tags and effort are unchanged;
  - a replay is a no-op;
  - another runner's entry gets 403, and a missing entry gets 404;
  - someone else's garment, a newly retired garment and an empty kit are each
    refused;
  - a retired piece already on the kit is kept;
  - a garment deleted between the read and the batch writes no row;
  - PUBLIC kits are purged and others are not;
  - `piecesContext` holds the retired pieces of the entry.
- dom `KitPicker.dom.test.tsx` (extended) covers the outside row and its label,
  the label going when the runner leaves, the chip's pressed state, its words
  and its name.
- dom `ChangePieces.dom.test.tsx` covers the save bar's sentences in all four
  combinations, Cancel, the failure band, and a refused empty kit.
- dom `EntryDetail.dom.test.tsx` checks that the pill is shown to the owner
  only, and covers "Pieces saved.".
- The journey `e2e/verdict/verdict.journey.spec.ts` (extended): from the
  entry, Change pieces, unpick the flagged piece, pick another, then save. It
  is a journey step because it is a new route with a server function wired to a
  screen.
- `verification-class.test.ts` gets the two new rows.

## Issues

- Closes: #1305, #1306, #1258.
- Opens: none yet.

## Open questions (guesses being built)

1. **Retired pieces already on the kit** are drawn pressed in their group so
   the runner can keep them or take them off. Once taken off, they cannot be
   added back. If they were not drawn, a save would drop them without a word.
2. The board labels the entry's list PIECES, but D's built label is "Kit". I'm
   keeping "Kit" because the ruling does not name a rename.
3. The flag in the save sentence is drawn as D's bracketed word (`[TOO MUCH]`).
