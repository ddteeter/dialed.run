# Design: 295 the kit picker (wave 21a)

## Problem

A2's closet picker filters on the run's air temperature (`conditions.tempC`
in `feed/attach/picker.ts`) and doesn't say which temperature it uses.
Everything else that reasons about comfort works in feels-like (#1256; the
owner, 2026-11-28: "Everyone is going to be perceiving everything through
perceived temp"). Separately, a piece picked under ALL › that the filter
hides disappears from A2, so the kit looks smaller than it is (#1257).

## Approach

- **`pickerGroups`** matches a piece when its `est_temp_low_c..high_c`
  contains `conditions.feelsLikeC`. The file's own header already said
  feels-like. A piece's range is then read as a feels-like range, and that
  is how runners enter one.
- **The words** (owner, 2026-11-29, on #1256): `conditionsWords` draws
  `feels 36° damp` through `measuredLine`'s existing `feels` form, so the
  chip, the chip's spoken name ("feels like 36 degrees damp") and A2b's
  `4 of 14 match feels 36° damp` all come from one function. The Most
  likely card already matches on feels-like (`prefill.ts`), so its lines
  switch too: `Checking what you wore at feels 36°`, `No usual kit at feels
36° yet.`, `Most likely · from feels 38° damp, Aug 14`. The header line
  keeps the air reading (`6.2 mi · 41°F damp`), so both numbers stay on
  the screen.
- **A picked piece always shows on A2** (`KitList`). With the filter on, a
  row shows its matches, then any piece in the kit, in the order
  `pickerGroups` gives. A piece unpicked on A2 stays in its row until the
  page is left, so a tile never vanishes under the finger that pressed it.
  The `+ CATEGORY` chip counts and `Showing N of M` count what is shown.
  A2b is unchanged: its filter is its own, and it already lists every pick
  with the filter off.
- **Two marked guesses.** The boards draw no picked piece outside the
  filter: the guess is a plain pressed tile after the matches, with no
  extra mark (Design 376, #1305). The boards also don't say how a
  `+ CATEGORY` chip shows its picks: the guess is that its count includes
  them (Design 377, #1306). Both are recorded in
  `docs/design-deltas/295-kit-picker.md` and marked in the code.

## What else was checked (one word, one thing)

- **The closet's WORKS AT** compares the range a runner asks for with each
  piece's range, and reads no run's temperature. Both sides are piece
  ranges, which are now read as feels-like. No change.
- **The Call** isn't built yet: `/call` is the O6 teaser, and the only
  suggestion logic today is A2's Most likely, which already uses
  feels-like. The Call Epic board draws its answer ranges around the air
  temperature (`41° damp feels 36°`, `8 of 9 · 38–46°`), against the
  owner's feels-like call: Design 378 (#1307).
- **Docs:** `docs/contracts.md`'s `est_temp_*` columns and `docs/product.md`
  §A2 now say the range and the filter are feels-like.

## Contract touches

- Schema changes: **none**. Routes: **none**. Bindings/queues/crons: **none**.
- Screens: A2, A2b (`docs/product.md`). One design-delta file.

## Test plan

- `test/feed/picker.test.ts` (worker): a piece that matches on feels-like
  but not on air matches, and the reverse doesn't. The fixture's air and
  feels-like values differ enough that either one reaching the code fails.
- `test/modules/attach-kit.dom.test.tsx` (ui): the chip draws and says
  "feels …"; A2b's meta line; the Most likely waiting, none and
  from lines; with the filter on, a picked out-of-filter piece is a pressed
  tile on A2, the counts include it, and unpicking it on A2 leaves it shown.
- e2e: the A2 conformance transcripts change wording; re-record them, and
  the demo video shows a pick under ALL › staying on A2.

## Issues

- Closes: #1256, #1257.
- Opened by the coordinator: #1305, #1306, #1307 (Needs Design).

## Open questions

- The two drawings above are guesses (#1305, #1306). Everything else is
  settled by the owner's calls on #1256 and #1257.
