# Design: 381 Swift foundations (wave 33, lane 33-ios)

## Problem

The app's screens need the web's colours, measures and run rules, and D-250
to D-261 forbid keeping a second copy by hand. This lane builds what every
feature lane stands on: one reader for T1, the measures and formatters in
Swift held to the web's own answers, and the rules that turn a workout into a
run. Packages DES-04 (#1944), PLAT-14 (#1961) and PLAT-02 (#1956). The specs
are `docs/ios/workplan/07-design.md` and `03-platform.md`; the design tokens
(DES-05 and after) are design 382.

## Approach

**PR 1, web only: #1944.** `scripts/design/t1.ts` exports `parseT1(html)`.
The contrast test and the e2e conformance helper import it, and a scan
fails a second pattern for T1's rows.

**PR 2: #1961.** `scripts/ios/golden-vectors.ts` runs the web's functions
over chosen inputs; `scripts/ios-golden-vectors.ts` writes the answers to
`ios/Packages/DialedDomain/Tests/DialedDomainTests/Golden/`, one JSON file a
subject. A Vitest test regenerates and compares, so a changed web rule fails
the web's own suite until the vectors, and then the Swift, follow. The Swift
in `DialedDomain/Measures/` is written against the vectors.

**PR 3: #1956.** Workout, dedupe and payload in `DialedDomain`,
`WorkoutSource` in `DialedPlatform`. Pure Foundation, no HealthKit.

No Swift is written until 32b's stop and commit gates run here (D-258). PR 1
and the web half of PR 2 don't wait.

### What the vectors hold

- The inputs are picked for where Swift and JavaScript part: `Math.round`
  takes a half up, `-2.5` to `-2`, where Swift's `rounded()` goes away from
  zero; `toFixed(1)` takes an exact tie up, 1.25 km to `1.3`, where
  `String(format:)` gives `1.2`; a rounded `-0` prints `0`; a drawn minus is
  U+2212.
- **The said half comes too.** The workplan lists the drawn formatters, and
  the web since moved to `{ shown, said }` pairs (design 339). VoiceOver
  needs the said half, so each listed measure's pair is a vector.
- **Days** come from `runDayOf` and `clockLabel` in named zones, at past
  instants, over a clock change and a day boundary. No function that asks
  for the device's zone or locale has a vector.
- **The verdict's hue** is a role name. The web's table is a class string,
  so the script reads the role out of `bg-…` and `text-…`, and throws if a
  verdict has none.

## Contract touches

- Schema changes: **none**. Routes: none. Bindings, queues, crons: **none**.
- Protected paths, for the owner's label: `scripts/`, `test/architecture/`.
- No screens. The Health data rule's field list is built to, not changed.

## Test plan

All vitest `node` or Swift Testing; nothing here needs a browser.

- `test/scripts/t1.node.test.ts`: every row the table names is read, with
  both values; no other file has a pattern for T1's rows.
- `test/architecture/ios-golden-vectors.node.test.ts` (`.node`, not the
  workplan's `.test.ts`, because it reads the disk): the committed files are
  exactly what the web answers now, and none is left over.
- Swift: each vector file replayed; property tests for the overlap rule; the
  payload's encoded keys equal the Health data rule's list.
- Proof run, recorded in PR 2: a rounding rule changed in `measures.ts` fails
  the drift test.

## Issues

- Closes: #1944, #1961, #1956.

## Open questions (proceeding on the marked guesses)

- Guess: `measuredLine`, `rangeForms` and `worksAtForms` get vectors with the
  first screen that draws them, not here; the workplan's list leaves them out.
- Guess: an unknown time zone reads as UTC in Swift too. `Intl` and
  `TimeZone(identifier:)` accept different odd names, so the vectors hold
  only IANA names and plain nonsense.
