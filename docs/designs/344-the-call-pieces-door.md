# Design: 344 The Call: the closet's pieces door, one verdict count, the hover tints

> Wave 28, lane 28c. Issues #1168, #1164, #450, #821. The Call's screen is
> not mounted on `/call` here (owner, 2026-12-06): wave 29 mounts it with
> Round 69's answers, and #1168's door is shaped for that.

## Problem

The Call's request reads the runner's pieces through `listItems`, which
also scans the runner's whole kit history for each piece's record, a read
the Call never uses (#1168). The Call tab's ladder and the Call itself
count verdicts from two places, so for a few hours after a run they can
disagree by one at the fifteenth verdict (#1164). Round 19's two hover
tints are ported and nothing wears them (#450). And eight tests that
render nothing run under happy-dom without anyone having chosen it (#821).

## Approach

**#1168, `piecesOf`.** A closet sub-module, `src/modules/closet/pieces/`,
with its own door: `piecesOf(db, userId)` returns each current piece as
`{ id, group, range, label }`. One read of the runner's unretired
garments in the order they were added, one of the linked products'
defaults (none when nothing is linked), and no history scan. `group` and
`range` are the closet's own (`toItemView`). `label` is `garmentLabel`,
the name the closet grid shows, because the mounted screen needs a
`names` map (`B2Options.names`) and the door should hand it over in the
same read. `listItems` and `piecesOf` share the row read (`closetRows`)
and the defaults lookup, so the two doors cannot drift.
`call/request/closet.ts` reads through it; the request's shape is
unchanged and its cost drops from five statements to four.

A sub-module, not two names on the closet's door: that door is at its
pin (21 names, `module-shape.json`), and a name on it that only the
unmounted Call reads is dead in production (`knip-doors`). Until wave 29
mounts the Call, the sub-module is unreached in production, as all of
`call/` is.

**#1164, one count.** After 27g's #1643 merges. The scorer counts
`request.history.length`, read from the settled copy in core (D-156,
D-175); the ladder counts from the weather cache as soon as a run's first
hour is in. The recommendation, and the owner's call, is which count
gives way. See Open questions.

**#450, the hover tints.** `--action-hover` and `--ink-hover` go on the
shared button looks in `src/ui/form.tsx` on hover and on press
(`hover:` and `active:`), never at rest, as T1 says: "a state, never a
resting surface". The chosen chip's ink fill takes `--ink-hover` on press
(the archived product rules, §6c A3). Disabled buttons do not tint.
Buttons outside `form.tsx` that fill with `--action` or `--ink` by hand
are listed; those in files wave 27's tail or another lane holds become an
issue.

**#821, which project.** Per file, by subject. A test about a screen's
contract (tokens, motion, contrast, accessibility CSS) stays in `ui`,
under the owner's 2026-11-16 note. A test about a surface that is not the
app's UI and only reads the tokens to pin its own copy (security headers,
the OG image palette, the email palette, the browser's theme colour) moves
to `node`. `kit-push` renders a hook and stays. The testing rule gets the
line that says so.

## Contract touches

- Schema changes needed: **none**. #1168's read is covered by the
  closet's existing index on the runner's garments.
- New route files: none. New bindings/queues/crons: **none**.
- Screens: no new screen. #450 changes every action and ink button's
  hover and pressed state across the app.

## Test plan

- `test/closet/pieces.test.ts` (worker): group, the set range, the tables'
  guess, a linked product's defaults, retired left out, another runner's
  never, the label as the grid names it, order added.
- `test/call/request/request.scaling.test.ts`: four statements, not five.
- `test/call/request/closet.test.ts`: unchanged, still green.
- `test/ui/form-hover.dom.test.tsx` or the existing form test: each filled
  look carries its tint on hover and press, and none at rest.
- `test/ui/contrast.dom.test.tsx`: ground on `--ink-hover` and ink on
  `--action-hover` pass, both themes.
- #821: the moved files pass under `node`; timings before and after.

## Issues

- Closes: #1168, #450, #821, and #1164 once decided and built.
- Opens: buttons #450 cannot reach in this wave, if any.

## Open questions

1. #1164 (owner): which count gives way. Recommended: the ladder reads the
   settled copy too, so the tab never says a Call is ready that the Call
   would refuse; the cost is that the ladder moves a few hours after a run,
   not at once. To be asked once #1643 merges.
2. #450 (design): press as well as hover, and no tint on a disabled
   button. Proceeding on both.
