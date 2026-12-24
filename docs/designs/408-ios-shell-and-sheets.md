# Design: 408 the iOS shell, bars and sheets

> Lane 33b, wave 33. #1953 (DES-13), stacked on 33-ios's design 406; the sheets
> also need design 407's buttons. Rulings: `docs/design-deltas/` round 72 items
> 6, 7a to 7i and 10f, round 73 items 5, 13 and 16.

## Problem

Every screen needs the same frame: its ground, its title, its bar, and sheets
that ask and close the same way. Without these parts each lane builds its own.

## Approach

`DialedDesignSystem`:

- **`Screen(.<id>, chrome)`**: the ground, one scrolling column with gutters
  from the safe area, and the id `screen.<id>`. It extends 32b's.
- **`ScreenChrome`**: what is at the top. `tabRoot` has our title, `pushed` the
  system's Back and small title, `signedOut` the wordmark, and `band` a band the
  bar's buttons float on.
- **`AppShell`**: the system's tab bar with our glyphs, and `LogRunButton` in
  the system's bottom accessory above it, on every tab (owner, 2026-12-22). A
  page brings its own navigation stack, since a deep link sets that stack's
  path.
- **`brandSheet`, `confirmSheet`, `SheetReceipt`, `PermissionPrimer`**: 33-ios's
  drafts, taken over with the work.

- **`SheetLeaving`**: how a sheet may be left. With something to lose, Close and
  a swipe ask the same question (owner, 2026-12-22), and the screen says when,
  and in which words. iOS reports a refused swipe only to the presentation's
  UIKit delegate, a place SwiftUI holds, so `RefusedSwipe` takes it and passes
  on what SwiftUI is told of a sheet closing. iOS reports one only after a long
  pull: 118 points never did and 200 did, and a short sheet at the foot of the
  screen has about 120. So `RefusedSwipe` also watches the drag, and
  `SheetSwipe` decides: the sheet sank, and the finger was heading past half its
  height. Measured on a simulator (iOS 26.5), it asks for each of the drags
  tried that closes a sheet free to close, and for none that leaves one open.

`DialedDesignCore` gains `SheetSwipe`, and `DialedDomain` gains `AppTab`, the
four tabs in order.

## Left out

- **`BellButton`**: the friends build has no bell (owner, 2026-12-22). It comes
  with #2009.
- **The app itself.** `App/` keeps its placeholder until there are screens to
  put in the tabs; the shell runs in a specimen.

## Contract touches

Schema, routes, bindings, `project.yml`: **none**.

## Test plan

- `AppTabTests` (macOS): the tabs' order and words.
- `ShellSpecimenTests` (simulator): each tab is one and is named; "Log a run" is
  a button, not a tab, at least 44 points high and above the bar, in light, in
  dark and in the largest text, and answers a tap at its end; logging a run
  leaves the tab as it was; a pushed screen has the system's title.
- `SheetSpecimenTests` (simulator): closing by the button and by a swipe, a
  flick, a slow drag and Close that each ask, a sheet that opens and closes
  after one that asked, a waiting sheet that stays, one with no Close, the
  receipt, the page before a permission, both confirms.
- By hand, on a phone with VoiceOver: focus on a sheet's heading as it opens,
  and the escape gesture on one with something to lose. No test covers these.

## Open questions

- **Whether a slow drag asks.** On the simulator a drag at 500 points a second
  moved a sheet with something to lose, and iOS reported no try at closing it.
  Told of one directly, the sheet asks. The tests now try a slow drag and a
  flick apart.
