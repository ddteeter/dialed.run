## Built for the kit picker and its pieces (wave 23, design 312)

This section covers round 65's rulings 376, 377 and 380, as built. It also lists
the guesses still open on their Design asks.

- **The outside row (376, #1305).** With the filter on, a row's matches come
  first. The pieces the filter would hide come after them, in a tile row of
  their own under one MONO.xs label in ink-2 (`--quiet`):
  `Picked · outside feels 36°`. These are the pieces in the kit, plus any
  pressed on this page. The tile is a normal pressed tile, with no mark of its
  own. With the filter off, the label goes and the pieces rejoin their row. A
  piece unpicked on A2 stays until the page is left. This replaces design 295's
  guess.
- **The picked chip (377, #1306).** A `+ CATEGORY` chip that holds picks is
  pressed (chalk: `bg-ink`, `text-ground`) and reads `+ Gloves · 1 picked`. Its
  accessible name is `Gloves, 3 pieces, 1 picked`, where the piece count is
  what the chip showed before. It names no piece. It has no `aria-pressed`,
  because it opens A2b and is not a toggle. This replaces design 295's guess.
- **Change pieces (380, #1258).** The owner's entry has a `Change pieces`
  QUIET_PILL at the foot of its kit list. It opens `/feed/pieces/$entryId`,
  titled `Change pieces`: A2 as built, filtered by the run's feels-like, with
  the entry's pieces pressed. The page has no MOST LIKELY card and no photo
  row, since the board draws neither.
  - The save bar sentences are `Winter tights comes off, and its [TOO MUCH]
flag with it.` for each removed piece that has a flag, and `This run is on
the feed, so runners see the new pieces.` on a shared or public entry. Under
    them sit `Save pieces` (CHALK_PILL) and `Cancel` (QUIET_CANCEL). With
    neither sentence, it is `Save pieces` alone.
  - A failed save says `Not saved` under the button. The owner chose this
    wording on 2026-11-30, and it is the existing kicker.
  - A save replaces the page with the entry. The entry shows `Pieces saved.` in
    TYPE.small `--label` above the pill, and in the status region.
  - The owner approved the words on 2026-11-30.
- **Guesses, each on its Design ask:**
  - Retired pieces already on the kit are drawn pressed in their group, so a
    save never drops them in silence. Once taken off, they cannot be put back
    (Design 387, #1399).
  - D's list keeps its built label `Kit`, though the board draws `PIECES`
    (Design 388, #1400).
  - The flag in the save sentence is D's own bracketed mark, `[TOO MUCH]`
    (Design 389, #1401).
