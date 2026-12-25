# Design: 397 the iOS UI harness and accessibility tier (TEST-05, wave 33, lane 32b)

## Problem

A screen test should prove a screen can be used with VoiceOver, large text and
a finger, not only that it appears. One call, `checkScreen`, does that for
every screen the feature lanes build. #1927.

## Approach

`checkScreen` runs the checks of `docs/ios/workplan/05-testing.md`, section 5,
and writes what it finds as the lines `ios/scripts/results` already reads
(`docs/ios/testing.md`, "The check files"). It is built in two parts:

1. **Without Swift** (written): `results --coverage`. `checkScreen` writes a
   `visit` each time it runs, and the script compares the visits with
   `ScreenID` and `a11y-coverage.json`.
2. **Swift**, run on an iPhone 17 simulator on iOS 26.5: `ios/UITests/Support/`, the screen of planted defects in
   `DialedDebugHooks`, and `HarnessScreenTests`.

Choices the plan leaves open, or that differ from it:

- **The coverage check is a script's, not a test teardown's.** No teardown
  runs after every suite, on every simulator; `results` reads them all.
- **It is a separate option**, because a run of one screen visits one screen.
- **It reads `ScreenID` from its source**, so there is no second list.
- **The checks read values, not the app.** A snapshot becomes a
  `ScreenElement`, so the target walk, transcript, baseline and edge rules are
  tested without launching anything (`HarnessRuleTests`).
- **An issue seen in two viewports counts once**, and two alike in one count
  twice, so a baseline's exact count does not depend on where scrolling stops.
- **Audit issues go in the check file**, with their detail, not in a second
  text file.
- **"Reachable" at the largest size** means a control's middle was on screen in
  some viewport. Asking XCTest whether each is hittable takes a round trip per
  control.

- **The wordmark's name is allowed, and only that.** The audit calls the label
  "dialed.run" not human-readable. It is the product's name and the web says it
  the same way, so `checkScreen` drops that finding for that exact label
  (owner, 2026-12-23), instead of a baseline entry on every screen with it.
- **A run that asks for dark proves the screen is dark.** A new simulator
  ignores a test's switch until `simctl` has set it once (#2194), and the
  checks would pass over a light screen.
- **Contrast is audited first, on its own** (`Support/Audit.swift`). After the
  Dynamic Type check has moved the page a few points, Apple's contrast check can
  meet a text with less than 5 pixels on screen, and it loops forever on one.
  Asking again was tried: the same picture gets stuck again, and with time
  limits on XCTest waits the test's whole allowance for the first answer.

## Contract touches

- Schema, routes, bindings: **none**.
- `a11y-audit-baseline.json` joins the list in `protected-paths.yml` (owner,
  2026-12-23). The plan named `sanctionedFiles`, which excuses code patterns in
  a file and does not stop an edit to it.

## Test plan

- `test/scripts/ios-loop.node.test.ts` (node): a visited, an unvisited and a
  wrongly listed screen; two bundles; no `ScreenID`.
- `HarnessScreenTests` (screens tier): one planted defect per launch, each
  caught or recorded as not caught; a clean screen passes twice.

## Issues

- Closes: #1927.

## Open questions

- Whether the largest-size checks can see a truncated label. The Swift session
  measures it.
