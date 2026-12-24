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
2. **Swift** (next): `ios/UITests/Support/`, the screen of planted defects in
   `DialedDebugHooks`, and `HarnessScreenTests`.

Choices the plan leaves open, or that differ from it:

- **The coverage check is a script's, not a test teardown's.** No teardown
  runs after every suite, on every simulator; `results` reads them all.
- **It is a separate option**, because a run of one screen visits one screen.
- **It reads `ScreenID` from its source**, so there is no second list.

## Contract touches

- Schema, routes, bindings: **none**.
- The owner adds the `sanctionedFiles` entry for `a11y-audit-baseline.json`.

## Test plan

- `test/scripts/ios-loop.node.test.ts` (node): a visited, an unvisited and a
  wrongly listed screen; two bundles; no `ScreenID`.
- `HarnessScreenTests` (screens tier): one planted defect per launch, each
  caught or recorded as not caught; a clean screen passes twice.

## Issues

- Closes: #1927, once the Swift part has run on a simulator.

## Open questions

- Whether the largest-size checks can see a truncated label. The Swift session
  measures it.
