# Design: 368 Shell motion (wave 30, lane 30d)

## Problem

At laptop width, opening a closet item or a feed run played the phone's
`push`: the page started 8px right and slid back. The owner saw no fade
(#1739) and a left edge that "shifts then settles" (#1738, 2026-12-10),
which is that slide, not the scrollbar. Switching closet groups flashed
the top-left tile (#1736).

## Approach

**1. Width-aware types (#1739, #1738).** The router and CSS work: a real
router in Chromium starts `nav-push` and runs its keyframes. But
`lib/nav-types.ts` ported only NAV's 390 column. Every NAV row's 620/1040
columns are `swap`, `panel` or `cut`, and `cut` exactly where 390 cuts
(all 26 rows, read from `motion.js` by a test). So from `BREAKPOINT.wide`
the resolver answers `swap` (no `nav-back`) for every edge that moves.
`lib/browser/nav-transition.ts` reads the width at each navigation, and
`router.tsx` holds one reference. **Guess, Design 432 (#1751):** `panel`
plays as `swap`, since R54·168.1 and R56·245 withdrew the panels at width,
and `nav-panel` has no CSS (it would be the UA's full-page crossfade).

**2. The group switch (#1736), measured frame by frame on the real
closet, old code then new.** Three defects:

- **Add moved.** The hook FLIPped every child, so Add slid across the new
  tiles, after riding up into the first cell while a whole grid folded.
  Now only rows move (`ROW_CLASS`), Add's shape follows the tiles on
  screen, and Add is not drawn while every tile is leaving.
- **The collapse stalled at 44px.** The tile link's `target` beat
  `collapsing-row`'s `min-height: 0`; the leaving row now outranks it.
- **The old first tile was drawn over the new one** (group → All): a
  travelling row painted above the arrivals. It now travels at `z-index:
-1` inside the `isolate` grid. **Guess, Design 433 (#1754):** under
  the arrivals, rather than arrivals waiting for it to land.

## Contract touches

Schema, bindings, routes: **none**. No screen changes shape.

## Test plan

- `test/lib/nav-types.test.ts` (unit): the wide columns pinned to
  `motion.js`; closet → item, You → feed run, tabs and flow steps at width.
- `test/lib/nav-transition.browser.test.ts` (browser): a real router with
  the app's types and `motion.css`. Push at 390 and 719, swap at 720 and
  1280, none between tabs. Only a real browser starts a transition.
- `test/ui/list-switch.browser.test.ts` (browser): a closet-shaped grid
  with the app's own `collapsing-row` and `target`, sampled every frame of
  three kinds of switch. Add is never over a tile or animated, a leaving
  tile folds past 44px, an arrival is always on top, survivors still move.
- `list-motion.dom.test.tsx`, `closet-grid.dom.test.tsx` (ui): the Add
  cell's hiding and shape, a non-row child never moved, the grid `isolate`.
- Demo video: closet → item at 1280 and 390; group → All, before and after.

## Issues

- Closes: #1739, #1738, #1736. #1737 is Design 430, not built here.
- Opens: #1751 (Design 432) and #1754 (Design 433), filed by coordinator-30.

## Open questions

- Design 432 (#1751): at width, do NAV's `panel` rows play `swap`?
- Design 433 (#1754): when a filter keeps and adds tiles, do the kept ones
  travel under the new ones, or do the new ones wait for them?
