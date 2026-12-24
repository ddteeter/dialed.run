# Design: 418 iOS Reduce Motion in test runs (wave 34, lane design-ios)

## Problem

33-ios built DES-09 (#1949, design 382). Reading it against `design/motion.js`
left two gaps. The UI harness passes `-reduceMotion`, and nothing in the app
reads it, so a Reduce Motion run moves as usual and proves nothing. And a
rolling digit takes 90 ms where "Numbers & temps" gives it 140 ms.

## Approach

- **The digits** use `.arrive` (`quick`, `snap`), as that move's own comment
  says. Under Reduce Motion they still swap at once: `REDUCED_MOTION` says
  "Digit rolls become instant swaps", the one exception to the 90 ms fade.
- **One value says whether motion is reduced**: `isMotionReduced`, in
  `Motion.swift`, true when the phone's setting is on or `forcesReducedMotion`
  is. The four modifiers that asked the phone read it instead.
- **`DialedDebugHooks` reads the argument** and `DebugScreen` sets
  `forcesReducedMotion`, as it does `signsText`. `#if DEBUG` stays in that
  package alone. In Release the value exists and nothing sets it.
- `configure(_:arguments:)` defaults to the process's arguments, so
  `CompositionRoot` does not change.
- **`check-release` is unchanged.** It looks for the environment keys, and
  the argument is read in the same `#if DEBUG` block as they are. It could not
  find this one by itself: Swift stores a string of 15 bytes or fewer in the
  code, where `strings` does not see it.
- **The lint** (#1950, 33-ios's branch): `design-motion` also covers
  `DialedDesignSystem` except `Motion.swift`, and refuses
  `accessibilityReduceMotion`, which would miss the argument. Sent to 33-ios
  as a patch.

## Contract touches

- Schema, routes, bindings, queues, crons: **none**. Screens: none.

## Test plan

- `MotionSpecimenTests` (XCUITest, `Screens`): the brackets' pixels change
  over time without the argument and never with it. The first half shows the
  test can see a breath. It fails if the argument is ignored. Only a UI test
  can see this: the views have no macOS tests.
- `CompositionRootTests` (hosted): the argument is read, and off without it.
- The other moves are too short to catch on a simulator. They read the same
  value, and the lint keeps it so.

## Issues

- Part of: #1949.

## Open questions

None.
