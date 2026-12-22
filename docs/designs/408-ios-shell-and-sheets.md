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
- `ShellSpecimenTests` (simulator): each tab is one and is named, "Log a run"
  is a button and not a tab, one title at the top level, light and dark.
- `SheetSpecimenTests` (simulator), with the sheets: focus on the heading, the
  escape gesture, a locked sheet that stays, both confirm forms.

## Open questions

- **Can "+" sit beside the system's bar without being a tab?** The system puts
  a button there only for a tab with the search role. A simulator decides
  whether ours fits. Until then `besideTabBar` is a guess, in one place.
- **Swiping away a sheet with typed input must ask first** (item 7c). SwiftUI's
  call for that is not on iOS, so it takes UIKit's
  `presentationControllerDidAttemptToDismiss`.
