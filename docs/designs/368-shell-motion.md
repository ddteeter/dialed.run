# Design: 368 Shell motion (wave 30, lane 30d)

## Problem

At laptop width, opening a closet item or a feed run plays the phone's
`push`: the new page starts 8px right and slides back over 220ms. The
owner sees no fade (#1739) and a left edge that "shifts then settles"
(#1738, owner, 2026-12-10). Separately, switching closet groups flashes
the top-left tile (#1736).

## Diagnosis (measured)

- The router and the CSS work. A minimal router in Chromium, using the app's
  `viewTransitionTypesFor` and `motion.css`, starts `nav-push` and runs
  `nav-push-in` on `::view-transition-new(root)`. The built CSS keeps every
  `:active-view-transition-type()` rule.
- `src/lib/nav-types.ts` ports only NAV's **390** column. Its header says
  the 620/1040 columns waited for task 115's layouts, and those have since
  shipped. So every width plays the phone type.
- #1738 is the same slide, not the scrollbar. The owner saw "shifts then
  settles", which is the push's travel. A scrollbar change would be an
  instant snap. No `scrollbar-gutter` change without a measurement that
  shows one is needed.

## Approach

**1. Width-aware types.** Every NAV row's 620 and 1040 columns are `swap`,
`panel` or `cut`, and a row is `cut` at width exactly when it is `cut` at 390. That holds for all 26 rows, and a test reads it out of `motion.js`.
So at width (`BREAKPOINT.wide`, 720 and up) the resolver answers:

- `cut` where the phone answers `cut` or nothing;
- `swap` for every other edge, with no `nav-back`, since swap is symmetric.

`panel` at width plays as `swap`. **Guess, pending Design 432 (#1751):** R54·168.1 and R56·245 withdrew the centred panels at width, so
notifications, the Call, onboarding and A1 now render in the same centred
column as everything else. NAV's own reason for `swap` ("detail is a
reflow in the column") then applies to them too. `nav-panel` has no CSS,
so typing it would play the UA's full-page crossfade, which the NEVER list
rules out.

- `src/lib/nav-types.ts`: `viewTransitionTypes(from, to, isBack, isWide)`,
  and `viewTransitionTypesFor(change, isWide)`.
- `src/lib/browser/nav-transition.ts` (new, client-only): reads
  `matchMedia(WIDE_MEDIA_QUERY)` at the moment of navigation. The router
  calls `types` only in the browser, so this module is never loaded on
  the server. `router.tsx` keeps a single reference.

**2. #1736: reproduce first.** Record a slowed group switch frame by frame
before choosing a fix. Suspects: `useIsRowFull` reads the _new_ count
while the old tiles are still held (the Add tile changes shape
mid-collapse); the closet's loader re-runs on every search change; the
hook's FLIP baseline. The fix and its test follow from what the frames
show. If the cause is not in the hook, its doc comment says so.

## Contract touches

- Schema: **none**. Bindings: **none**. Routes: none new.
- Screens: none change shape. NAV's 620/1040 columns are built (Round 12),
  with one guess (`panel` → `swap`), sent to Design.

## Test plan

- `test/lib/nav-types.test.ts` (unit): the width answers. It reads every
  NAV row's `at:` from `motion.js` and pins "wide is swap, panel or cut;
  cut iff cut at 390". It also covers closet → item, You → feed run, a tab
  (cut), and a log-flow step (cut) at width.
- `test/ui/nav-transition.browser.test.ts` (browser vitest, Chromium): a
  real router with the real resolver and `motion.css`. At 390 it observes
  a started transition of type `nav-push` running `nav-push-in`. At 1280
  it observes `nav-swap` running `nav-fade-in`, and a tab edge starts
  none. A browser test, because only a real browser starts a view
  transition. It is vitest, so Stryker can see it.
- #1736: a browser test that samples the frames of a group switch and
  asserts what the recording shows (written after the recording).
- Demo video (pr-demo-video): closet → item at 1280 and at 390, and the
  group switch.

## Issues

- Closes: #1739, #1738, #1736. #1737 is Design 430, not built here.
- Opens: #1751 (Design 432, `panel` at width), filed by coordinator-30.

## Open questions

- Design: at width, do the NAV rows marked `panel` play `swap`, now that
  the panels are withdrawn? Design 432, #1751. Building that guess.
