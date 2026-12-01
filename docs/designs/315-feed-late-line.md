# Design: 315 the Following feed's late line

## Problem

E1's compact conditions line streams in after the feed renders (#1167,
design 306). It sits above the posts, so a line that lands after the reader
has scrolled or moved into a post pushes the posts out from under them.
Design ruled how it may enter (R65·383, #1366), and its words go feels-like.

## Approach

R65·383: no reserved space, placeholder, waiting state or motion. The line
is inserted only if it arrives while the feed is at its top and nothing in
it has focus; otherwise it is dropped for that load. It isn't announced.
Its words: "18 runners logged feels 36° damp in the last 3 days."

What already holds: `LateCompactConditions` suspends with no fallback (no
space, no placeholder), the line draws with no transition, and it sits
outside the screen's one status region (nothing announces it). Those get
tests that pin them; the entry rule and the words are new.

**The entry rule (`consensus/components/CompactConditions.tsx`).**
`useLateLine(line, feed)` replaces the Suspense pair. Once the loader's
promise settles, it keeps the result only if the page is at its top
(`scrollY < 1`, so sub-pixel scroll counts as the top) and the focused
element is not inside the Following list (`feed`, a ref on its
`data-part="feed"` element). Otherwise the result is never kept: that load
is decided, and coming back to the top doesn't bring it in. A new load
(a loader refresh) decides again; until it settles, what the last one
decided stays, so a refresh never removes a line under a scrolled reader.

- **Client only.** The server renders no line, and the decision is made
  after hydration. A line that SSR streamed in is drawn by React's inline
  swap, which no check can see, and the client would disagree with it.
  The cost is that a line ready before the first paint now arrives just
  after hydration. Most loads have no line at all (5+ runners).
- **Held in `Feed`, not in the Following tab.** Switching to Your
  conditions and back unmounts the tab. Kept in `Feed`, a line that came
  in stays, and a dropped one stays dropped, for the life of the load.
- "In it" is the Following list (`data-part="feed"`): the board's
  "focused a post". The tabs, the title row and the bell sit above the
  line, so focus there doesn't move with it.

**The words.** `feelsConditions(band, units)` beside `matchedConditions` in
`ConditionsTab.tsx`, through `measuredLine`'s feels form, as the kit
picker's chip says it (D-212): "feels 36° damp". `matchedConditions` stays
for Your conditions' own sentences, which 383 does not name.

## Contract touches

- Schema changes needed: **none**
- New route files: none. `routes/feed/index.tsx` is unchanged.
- New bindings/queues/crons: **none**
- Screens: E1 (FEED-9's compact line). Design delta R65·383, ruled.
- Diagrams: no drawn flow carries the line.

## Test plan

All `ui` (`test/modules/feed.dom.test.tsx`): this is component state, and
happy-dom has `scrollTo` and focus.

- inserted when it arrives at the top with nothing in the feed focused
- dropped when it arrives scrolled by 1px, and still dropped after the
  page returns to the top and the screen re-renders
- dropped when it arrives with a post's control focused; inserted when
  the focus is on the Following tab button, above the line
- inserted when it arrives while Your conditions is showing
- an earlier load that settles after a later one does not replace it
- not inside any live region, and the status region stays empty
- the words: "18 runners logged feels 44° damp in the last 3 days." and
  the two-week and singular forms

The journey (`e2e/feed/feed.journey.spec.ts`) already waits for the line
after navigating to the feed at its top, and its assertions hold.

## Issues

- Closes: #1366

- Opens: #1443 (Design ask: the eyebrow on 383's frames)

## Owner's calls

- 383 gives "damp" only. "dry" and "rain" follow it, in the words the app
  already uses, so a wet hour says `feels 36° rain` (owner, 2026-12-01).
- 383's frames draw the eyebrow as SAME CONDITIONS alone. The ruling
  doesn't name the eyebrow, so the built one stays, with the feels range
  and the precip word. #1443 asks Design whether the board meant it to
  change (owner, 2026-12-01).
