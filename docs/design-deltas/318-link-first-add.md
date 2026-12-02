## Built from round 66's 390.1–390.3 (wave 24, design 318)

**The first step** (390.1, `AddPiece`). "Paste a product link" leads,
with its hint, a CHALK_PILL Continue, "Add by hand" (a SECONDARY_PILL) and
the "Paste several links" slot. The link is checked as the save checks it
(`productLinkSchema`). A denied link stays on the step, under the save's
own sentence. Anything else opens F, including a page with nothing to
read.

- **The title is "Add a piece"** (owner, 2026-12-01), as the board draws
  it and as D-102 names the page. F keeps it after Continue and by hand,
  so the page has one heading.
- **Continuing (Round 67 · 395.1, confirmed).** Continue's pending verb, in its
  breathing brackets.
- **Nothing said on success (395.2, confirmed).** F replaces the step, and
  F's own opening is what is heard.
- **A lost connection on Continue (395.5, confirmed)** shows the form's
  failure band with Try again. F does not open.

**F from a link** (390.2, `GarmentForm`'s `link`, `FromLink`)

- **The save keeps "Add to closet"** (owner, 2026-12-01), not the board's
  "Save piece", so F has one save label on both paths.
- **The leading link has no hint**, as drawn. By hand, the link keeps
  "Needs a brand and model", which is still true there (395.6, confirmed).
- **Colours (395.3, changed by Round 67).** FROM LINK and the teal edge
  are teal as text (`--dialed-text`). [READING] and a band's kicker (the
  miss band's, and NO READS LEFT) are hi-viz on dark, as built. On paper
  hi-viz cannot be text, so there they sit on an ink chip, as A1's hi-viz
  words do: an ink block's ground (`data-ground="ink"`, A1's conditions
  block), which draws no fill on a dark page (`FromLink`'s `HiVizWords`).
  The miss band stays ink-bordered with no fill.
- **Where the tag sits (395.4, confirmed).** FROM LINK is at the top right of
  the field's row, level with its label. The type's chips and the wind and
  water switches carry the tag. They never read "Waiting for the page",
  because they have no empty-state words to replace.
- **F asks every two seconds** while the read runs. It stops when the
  read is filled or missed, or two minutes after F opened.

**The miss** (390.3). One ink-bordered band above the fields with the
ruled words. The form's status region says it, and focus stays put. It
shows only when the read filled nothing.

**Out of reads (395.7, drawn as built).** A runner over their count
of reads (50, in a window of a day from their first) who pastes a link
gets F with the link kept and a band in 390.3's slot, worded by the
owner (2026-12-01): kicker NO READS LEFT, then "You can read this link
at {time}, or fill in the rest yourself." The time is
`viewerClockDayLabel`'s: "8:00 PM" later today, "8:00 PM tomorrow"
otherwise. The band behaves as the miss band does: the status region
says it, and focus stays put. 390.3's "Couldn't read the page" would be
untrue, because the page was never asked for. No read is queued: the
piece saves without one.

**The closet tile** (390.2). [READING] joins the tile's pills while the
piece's product has a read still inside its two minutes.
