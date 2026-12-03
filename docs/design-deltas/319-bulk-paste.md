## Built from round 66's 390.4 and 390.5, and round 67's 392–395 (wave 24, design 319)

**Bulk paste** (390.4, #1421). `/closet/drafts`, reached by "Paste
several links" from the closet's add (390.1): the quiet underlined text
control under "Add by hand", at the 44px target.

- **The box** is a new `ui/` primitive, `TextAreaField`: `FormField`'s
  box, so its edge, focus ring and error mark are the single-line
  field's, with the area in MONO.md (the board's 12px mono, at the
  nearest step), eight lines high, not wrapping a line.
- **The button** reads "Read links" over an empty box and counts the
  links once there are some ("Read 1 link", "Read 5 links"), so 390.4's
  label and 390.5's are one rule.
- **At 100 drafts the button is off** (owner, 2026-12-02): it keeps its
  label, is `aria-disabled` (never `disabled`) and is described by "You
  have 100 drafts. Add or remove some first.", which sits under it. The
  box stays editable. `SubmitButton` gained `off` for this.
- **What the box keeps.** After a read, every line it could not take
  stays in the box, and under the box each group sits under its words:
  "These lines aren't links." (390.4), and "These didn't fit." with "Up
  to 50 a paste, and 100 drafts at once. Add or remove some, then read
  these." (the owner's, 2026-12-01, with "remove" for "clear",
  2026-12-02).
- **A link past the runner's reads is a draft** (Round 67's 395.7, and
  the owner, 2026-12-02, on #1421): a row tagged NO READS LEFT, with no
  sub-line, counted as NEEDS YOU in the count line. It is kept, where
  the box lost it on leaving the page, and it holds no read until the
  runner asks.
- **Under the NO READS LEFT rows (guess, Design 398, #1460).** Until the
  reads come back: "You can read these at {time}, or add them by hand."
  (the owner's, 2026-12-01), {time} being when the runner's 24-hour
  window of reads ends, on their clock ("8:00 PM", or "8:00 PM
  tomorrow", `viewerClockDayLabel`). After: "Read N links" as an ink
  pill, which reads them only on the press (owner, 2026-12-02), with the
  paste's "Nothing read" kicker and "Reading" while it runs. Both sit
  under the list, in the box's look. They are cleared one at a time
  through "Remove draft" (owner, 2026-12-02).
- **The list** is absent until there is a draft. Its heading is "N
  drafts" at TYPE.title in the display face, with the count line under
  it, which names only the states the list holds. Rows are hairline-ruled
  on `--panel`. A state tag is teal text (`--dialed-text`) for FILLED,
  hi-viz for [READING] and NO READS LEFT, and pink for NEEDS YOU: the
  board's three colours. The board's pink is `--action`, a surface, which
  as MONO.xs text on paper is 3.5:1, so NEEDS YOU takes pink's text cut,
  `--cold-text` (T1), as FILLED takes teal's. The hi-viz tags sit on 395.3's ink
  chip, `HiVizChip` in `src/ui`, which F's [READING] and its band's
  kicker now share (moved out of 24a's `FromLink`).
- **A row's sub-line** is its brand and type (or category), "Reading the
  page" while it is read, and "Couldn't read the page" when the read
  found nothing.
- **"Add N filled pieces"** is the ink pill. The keep-reading line shows
  only while a draft is READING.
- **FILLED is what F's save takes.** A draft's fill counts only the
  fields its category has, as F shows only those, so a shoe read that
  also named a fabric is FILLED. A draft whose link was denied after its
  read is NEEDS YOU, since F's save refuses it.

**One draft in F** (`/closet/drafts/$draftId`). It is F as 24a builds it,
opened on the draft, under F's own heading "Add a piece" and with its
submit "Add to closet" (395, the owner's F words). A save from a tab left
open after the draft was removed saves nothing, and F's band reads "This
draft was removed." (owner, 2026-12-01, on #1421). A NO READS LEFT draft
opens under F's own out-of-reads band, "No reads left. You can read this
link at {time}, or fill in the rest yourself." (24a's words), and the
others with no read open under the miss band.

- **Removing a draft (Round 67's 392, #1437).** "Remove draft" is the
  quiet underlined text button under "Add to closet", on a draft in every
  state, with no confirm. It returns to the list, whose status region
  says "Draft removed." (history state, as a deleted garment's name is,
  so a reload does not say it again), and the count updates. F's way back
  reads "Drafts". F gained `afterSubmit` for the button.

**P2.5** (390.5, Round 67's 393 and 394)

- **"What do you run in?"** leads with the box under "Paste the links to
  the pieces you wear most, one per line.", then its drafts, then "Add by
  hand" as the secondary pill, then the step's one way on.
- **"Add by hand" opens the naming list in place (393, #1438)**, under
  the paste and its drafts, below the kicker OR NAME THEM. The button
  goes, and focus moves to the list's first control, the first piece's
  "Name it" (the board's "first name field"; this list opens a row's
  fields from "Name it").
- **The step always shows (394, #1439).** With nothing to name there is
  no "Add by hand", and nothing in its place.
- **One way on (394).** Skip holds the secondary slot as a secondary
  pill, reading "Skip for now" until a draft exists and "Next" after;
  the step's primary is the paste's "Read links". The naming list, once
  open, keeps its own saves and shares the step's Skip/Next rather than
  bringing its own (a guess under 393).
- **A draft opened from P2.5** returns to the closet's drafts page after
  "Add to closet", not to P2.5 (guess, under 393).

The status lines "1 draft added." and "N drafts added.", the band
kickers "Nothing read", "Not all added" and "Not removed", and "Reading",
"Adding" and "Removing" as in-flight labels are the owner's (2026-12-01,
on #1421).
