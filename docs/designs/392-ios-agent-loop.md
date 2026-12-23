# Design: 392 the iOS agent loop (TEST-03, wave 32, lane 32b)

## Problem

An agent building an iOS screen needs one short command per step (build,
test, look), whose answer fits in 20 lines and names the file and line that
failed. Raw `xcodebuild` prints thousands. The spec is
`docs/ios/workplan/05-testing.md`, section 6 and TEST-03. #1925. It stands on
design 388's lanes and slots.

## Approach

`sh` scripts in `ios/scripts/`: `sim`, `build`, `test-logic`, `test-hosted`,
`test-screens`, `journeys`, `results`, `shot`, `video`. `docs/ios/testing.md`
is their reference. Shared parts: `lib/run.sh` (a run's folder, its RESULT
line, the exit codes), `lib/plan.sh` (one test plan on the simulator) and
`lib/results.jq` (what Xcode and Swift Testing record, in one shape).

Where this differs from the workplan, and why:

- **The reader is `jq`, not a Swift script.** Both sources are JSON already,
  every script here uses `jq`, and it is tested on CI's Linux runner in the
  web suite. A Swift script would compile on each call.
- **Build errors come from the result bundle**, not from `xcbeautify`'s
  text. `xcresulttool get build-results` gives each error once, with its
  place, a linker's included.
- **Logic-test failures come from Swift Testing's event stream**, not xUnit,
  whose file has no line numbers. The packages use no XCTest.
- **`test-logic --changed` also runs what depends on a changed package**, as
  the gate does. It replaces `test-packages`, which nothing called.
- **A run is an environment failure (3) when `xcodebuild` fails and no test
  did.** Otherwise a simulator that would not start reads as a passing run.
- **Left to the packages that make what they need**: `probe` (TEST-12),
  `test-api` (TEST-08), `results --coverage` and what writes the check files
  (TEST-05). `results` already reads those files: `checks/*.jsonl`, one
  object per line, its fields in `docs/ios/testing.md`.

## Contract touches

Schema, routes, bindings, screens: **none**. Nothing protected.

## Test plan

`test/scripts/ios-loop.node.test.ts` (vitest `node`, because it runs a
shell), on design 388's throwaway machine. Its fixtures are what Xcode 26.6
and Swift 6.3.3 printed: a failing screen run, a failing package, a compile
error. **Built by hand, so not proven against the real tool:** the retry
(`Repetition`) and crash shapes, and the check files.

## Run for real, 2026-12-22

On an iPhone 17 simulator, on #1927's branch, which adds the tests they need:

- the build, all three tiers, `shot` and `video` pass;
- a planted failure (`TEST_RUNNER_PLANT_FAIL=1`) exits 1 in each tier and
  names its file and line, and a compile error exits 2;
- a second `test-hosted` after `sim boot` leaves it booted.

A wrong `IOS_RUNTIME` first exited 0: the tests ran on the lane's own
simulator and never read the pin. Each tier now compares the two before it
builds, and exits 3.

## Issues

- Closes: #1925.

## Open questions

None.
