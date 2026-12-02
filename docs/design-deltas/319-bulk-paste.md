## Built from round 66's 390.4 and 390.5 (wave 24, design 319)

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
- **What the box keeps.** After a read, every line it could not take
  stays in the box, and under the box each group sits under its words:
  "These lines aren't links." (390.4); NO READS LEFT and "You can read
  these at {time}, or add them by hand."; and "These didn't fit." with
  "Up to 50 a paste, and 100 drafts at once. Add or clear some, then
  read these." The last two are the owner's (2026-12-01, on #1421).
  {time} is when the runner's 24-hour window of reads ends, on their
  clock: "8:00 PM" later today, "8:00 PM tomorrow" if not
  (`viewerClockDayLabel`). The words were proposed by the coordinator
  and are open to the owner's veto.
- **The list** is absent until there is a draft. Its heading is "N
  drafts" at TYPE.title in the display face, with the count line under
  it, which names only the states the list holds. Rows are hairline-ruled
  on `--panel`. A state tag is teal text (`--dialed-text`) for FILLED,
  hi-viz text for [READING] and action pink for NEEDS YOU: the board's
  three colours as text.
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
opened on the draft, with "Add piece" as its submit. A save from a tab
left open after the draft was removed saves nothing, and F's band reads
"This draft was removed." (owner, 2026-12-01, on #1421).

- **Removing a draft (guess, Design 392, #1437).** F's way back reads
  "Drafts", and beside it a quiet underlined "Remove draft". 390.4 drew no
  way out, and a dead link would hold one of the runner's 100 drafts.

**P2.5** (390.5)

- **"What do you run in?"** leads with the box under "Paste the links to
  the pieces you wear most, one per line.", then its drafts, then "Add by
  hand" as the secondary pill, then Next and Skip, live from the start.
- **"Add by hand" opens the naming list in place (guess, Design 393,
  #1438).** It is today's P2.5 under the drafts, with its own Next and
  Skip.
- **The step always shows (guess, Design 394, #1439).** "Add by hand"
  shows only when the tap list left something to name. Until now P2.5
  went straight on to P3 with nothing to name.
- **A draft opened from P2.5** returns to the closet's drafts page after
  "Add piece", not to P2.5 (guess, under 393).

The status lines "1 draft added." and "N drafts added.", the band
kickers "Nothing read", "Not all added" and "Not removed", and "Reading",
"Adding" and "Removing" as in-flight labels are the owner's (2026-12-01,
on #1421).
