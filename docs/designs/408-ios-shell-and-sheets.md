# Design: 408 the iOS shell, bars and sheets

> Lane 33b, wave 33. #1953 (DES-13), stacked on 33-ios's design 406; the
> sheets also need design 407's buttons. Rulings: `docs/design-deltas/`
> round 72 items 6, 7a to 7i and 10f, round 73 items 5, 13 and 16.

## Problem

Every screen needs the same frame: its ground, its title, its bar, and sheets
that ask and close the same way. Without these parts each lane builds its own.

## Approach

`DialedDesignSystem`:

- **`Screen(.<id>, chrome)`**: the ground, one scrolling column with gutters
  from the safe area, and the id `screen.<id>`. It extends 32b's.
- **`ScreenChrome`**: what is at the top. `tabRoot` has our title, `pushed`
  the system's Back and small title, `signedOut` the wordmark, and `band` a
  band the bar's buttons float on.
- **`AppShell`**: the system's tab bar with our glyphs, and `LogRunButton`
  beside it. A page brings its own navigation stack, since a deep link sets
  that stack's path.
- **`brandSheet`, `confirmSheet`, `SheetReceipt`, `PermissionPrimer`**:
  33-ios's drafts, taken over with the work.

- **`SheetLeaving`**: how a sheet may be left. With something to lose, Close
  and a swipe ask the same question (owner, 2026-12-22), and the screen says
  when, and in which words. iOS reports a refused swipe only to the
  presentation's UIKit delegate, a place SwiftUI holds, so `RefusedSwipe` takes
  it and passes on what SwiftUI is told of a sheet closing.

`DialedDomain` gains `AppTab`, the four tabs in order.

## Left out

- **`BellButton`**: the friends build has no bell (owner, 2026-12-22). It
  comes with #2009.
- **The app itself.** `App/` keeps its placeholder until there are screens to
  put in the tabs; the shell runs in a specimen.

## Contract touches

Schema, routes, bindings, `project.yml`: **none**.

## Test plan

- `AppTabTests` (macOS): the tabs' order and words.
- `ShellSpecimenTests` (simulator): each tab is one and is named; "Log a run"
  is a button, not a tab, at least 44 points, and covers no tab; logging a run
  leaves the tab as it was; a pushed screen has the system's title.
- `SheetSpecimenTests` (simulator): closing by the button and by a swipe, a
  swipe that asks, a sheet that opens and closes after one that asked, a
  waiting sheet that stays, one with no Close, the receipt, the page before a
  permission, both confirms.
- By hand, on a phone with VoiceOver: focus on a sheet's heading as it opens,
  and the escape gesture on one with something to lose. No test covers these.

## Open questions

- **Where "+" goes.** The system puts a button beside its bar only for a tab
  with the search role. On the simulator an overlay covers You, and no inset
  narrows the bar. The bottom accessory is a real button, above the bar. The
  owner is being asked. Until then `besideTabBar` is the overlay, which must
  not ship.
