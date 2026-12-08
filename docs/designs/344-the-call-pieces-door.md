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
D-175); the ladder counted from the weather cache as soon as a run's first
hour was in. The owner's call (2026-12-06): **the ladder waits.** It now
reads the same copy, through one `where` both reads share,
`countedConditionsOf` in `feed/conditions`, so the Call's history and the
Call tab's ladder count the same runs at every moment. A new run joins the
ladder once its weather settles, a few hours after it ends.

The ladder's read becomes one statement on core (the counted copies,
`countedVerdictsOf`) plus the runner's units, never the weather database,
and does not grow with history. A runner with nothing counted costs one
statement. `tallyJudged` bands the counted verdicts.

**#1659, the profile counts the same.** The profile's coverage list
counted from the runner's last 200 entries and the weather cache, so it
could run ahead of the ladder for a few hours after a run, and fall behind
past 200 verdicts. The owner's call (2026-12-06): it counts the settled
copy too. `ownProfile` reads `countedVerdictsOf` for its bands, one more
statement on core (the `/feed/me` baseline goes from 21 to 22), and its
weather walk shrinks to the recent entries it shows, so it stops growing
with history. `tallyCoverage`, the cache-based count, had no caller left
and is deleted with its test.

**#450, the hover tints.** `--action-hover` and `--ink-hover` go on the
shared button looks in `src/ui/form.tsx` on hover and on press
(`hover:` and `active:`), never at rest, as T1 says: "a state, never a
resting surface". The chosen chip's ink fill takes `--ink-hover` on press
(the archived product rules, §6c A3). Disabled buttons do not tint.
Buttons outside `form.tsx` that fill with `--action` or `--ink` by hand
are listed; those in files wave 27's tail or another lane holds become an
issue.

Built in two parts. The first PR tints the shared looks and the hand-drawn
fills no other lane held. The second, once wave 27 closed and 28a merged,
reaches the rest: the copied Copy link pill, a pressed verdict flag chip,
the pieces card's That's it, a category chip holding picks, the verdict
backlog card's Log it, a tapped chip on the tap list, the closet filters'
open chip and chosen choice, and the verdict prompt's Did it work?. That
last one is a pill drawn inside a link, so it tints on the link's hover
and press (`group-hover:`, `group-active:`). A logged receipt's flag chips
are off (`aria-disabled`) and do not tint. CalibrateForm's fill stays with
lane 28b.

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
- #1164: `test/call/request/build.test.ts` checks that right after a run,
  before its weather settles, the ladder, the history and `verdictsSoFar`
  all say 1, then all say 2 once it settles (on main's ladder the first
  read said 2). `test/feed/ladder-read.test.ts` checks the entry's half of
  the copy alone is not counted, and pins the statements at one for an
  empty runner and two for 1 or 25 verdicts.
  `test/feed/coverage-tally.test.ts` covers the banding.
- #1659: `test/feed/profiles.test.ts` checks that an entry is on the
  profile at once and its band waits for the copy; `feeds.scaling` checks
  the profile's weather reads stop at a page.

## Issues

- Closes: #1168, #450, #821, #1164, #1659.
- Opens: none. The second PR reaches every hand-drawn fill but
  CalibrateForm's, which lane 28b holds.

## Open questions

1. #1164 (owner): which count gives way. **Answered 2026-12-06: the ladder
   waits** and reads the settled copy too, so the tab never says a Call is
   ready that the Call would refuse. The cost is that the ladder moves a
   few hours after a run, not at once.
2. #450 (design): press as well as hover, and no tint on a disabled
   button. Proceeding on both.
