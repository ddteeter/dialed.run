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

**#1944, web only.** `scripts/design/t1.ts` exports `parseT1(html)`.
The contrast test and the e2e conformance helper import it, and a scan
fails a second pattern for T1's rows.

**#1961.** `scripts/ios/golden-vectors.ts` runs the web's functions
over chosen inputs; `scripts/ios-golden-vectors.ts` writes the answers to
`ios/Packages/DialedDomain/Tests/DialedDomainTests/Golden/`, one JSON file a
subject. A Vitest test regenerates and compares, so a changed web rule fails
the web's own suite until the vectors, and then the Swift, follow. The Swift
in `DialedDomain/Measures/` is written against the vectors.

**#1956.** Workout, dedupe and payload in `DialedDomain`,
`WorkoutSource` in `DialedPlatform`. Pure Foundation, no HealthKit.

No Swift is written until 32b's stop and commit gates run here (D-258). The
web side doesn't wait: #1944, the vectors and design 382's contract ship as one
PR, a commit each, so three small changes cost one push gate. That PR closes
#1944; the others stay open for their Swift.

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
- Proof run, recorded in the PR: a rounding rule changed in `measures.ts` fails
  the drift test.

## Issues

- Closes: #1944, #1961, #1956.

## Open questions (proceeding on the marked guesses)

- Guess: `measuredLine`, `rangeForms` and `worksAtForms` get vectors with the
  first screen that draws them, not here; the workplan's list leaves them out.
- Guess: an unknown time zone reads as UTC in Swift too. `Intl` and
  `TimeZone(identifier:)` accept different odd names, so the vectors hold
  only IANA names and plain nonsense.

## The Swift

No new package. All of it goes in three of 32b's packages, each already made
from `_template-logic`: `DialedDomain` and `DialedPlatform`, both under the bar,
and `DialedTestSupport`, which is not. New edges in the manifests:
`DialedPlatform` and `DialedTestSupport` on `DialedDomain`. The import rules
that need to know are 32b's to change.

### #1961, `DialedDomain/Measures/` (built)

| public type                    | holds                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `TempUnit`, `DistanceUnit`     | `f`/`c`, `mi`/`km`; the raw values are the API's                                             |
| `Forms`                        | `shown` and `said`, so a view cannot take one half                                           |
| `Temperature`, `Band`          | `whole`, `label`, and an `init` from a number a runner set; a band's floor, middle and forms |
| `Distance`, `Pace`, `Wind`     | labels and forms; `Pace` is `nil` with no distance                                           |
| `RunDuration`                  | `clock` ("1:03:41") and `spoken`                                                             |
| `ThermalOffset`                | forms                                                                                        |
| `RunDay`                       | the observed zone, else the runner's, else UTC; day, prose day and clock labels              |
| `Audience`, `WritableAudience` | the stored set, `writable`, `word`, `isSeenByStrangers`                                      |
| `Verdict`, `VerdictHue`        | −2 to 2, `token`, `label`; and its hue as role names (`fill`, `onFill`, `text`)              |

- **Two internal rounding functions, and no other rounding.** A half goes up:
  the floor, plus one when what is left is 0.5 or more. (`floor(x + 0.5)` is
  wrong just under a half.) A tenth takes the exact product of the value and
  ten (`addingProduct` gives the part `*` drops), then rounds the same way.
- **Names from a fixed English table, fields from a Gregorian `Calendar`** in
  the given zone. No `DateFormatter`, so the phone's locale and 12- or
  24-hour setting cannot reach a label.
- **A hue is a role's name**, not a `Role`: `DialedDomain` does not depend on
  the design packages. A web test holds each name to the design contract.

- **One `init` finds a band**, from a reading or from a stored middle: a middle
  is inside its own band, so the web's `bandFloorC` and `bandFloorOf` agree
  there.
- **No singular "degree".** No band's end and no offset is one degree, so the
  branch could not be tested. The first measure that needs it (`rangeForms`)
  adds it, with its vectors.

Tests: every row of every group is replayed, and one test fails when a file has
a group the test's types do not read. `Golden/` is a test resource. Beside the
vectors: ties at a tenth that only look like ties, every whole degree a runner
can set, and all twelve months. Mistakes planted in a scratch copy (Swift's own
rounding, a hyphen for the minus, noon as morning, UTC for the run's zone) each
fail a test.

### #1956, `DialedDomain/Workout/` (built)

| public type                          | package             | holds                                                                                         |
| ------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------- |
| `WorkoutRecord`                      | `DialedDomain`      | what an adapter read, in plain values: id, kind, start, end, distance, setting, effort, start |
| `WorkoutSetting`                     | `DialedDomain`      | `indoors`, `outdoors` or `unknown`                                                            |
| `StartPoint`                         | `DialedDomain`      | latitude and longitude, rounded to two decimals in `init`, so no precise one can be held      |
| `WorkoutCandidate`                   | `DialedDomain`      | a record that passed; its `init` throws the refusal, and `isRecent` is the 12 hours           |
| `WorkoutRefusal`                     | `DialedDomain`      | why not: not running, multisport, too old, no length, already known                           |
| `RunInterval`                        | `DialedDomain`      | a run's start and length; `isSameRun(as:)` with `sharedPart` = 0.5 of the shorter             |
| `HealthRunPayload`                   | `DialedDomain`      | the Health data rule's fields, and nothing else                                               |
| `WorkoutAnchor`, `WorkoutBatch`      | `DialedDomain`      | `startingNow`, or opaque bytes; the records since one, and the next                           |
| `WorkoutSource`                      | `DialedPlatform`    | `workouts(after:)`, giving a batch                                                            |
| `HealthFixture`, `FakeWorkoutSource` | `DialedTestSupport` | seven named fixtures, for tests and `-FakeHealth`                                             |

- **`unknown` is a case, not a missing boolean**, so a view that switches on the
  setting has to say what it does with it. It is left out of the payload.
- **A run already known is known by its time alone.** The reads the app caches
  carry no Health identifier, and the server answers a repeated one itself.
- `-FakeHealth` is read by `DialedDebugHooks`, with PLAT-04's composition.

Tests: a table of records to candidate or refusal; the 12-hour edge on both
sides; overlap is symmetric, holds at exactly half and not a second under, and
a run inside another matches; rounding on both sides of zero; a payload with
every field encodes exactly the rule's keys; a payload with unknowns leaves
their keys out. Eleven mistakes planted in a scratch copy each fail one.

**The other end's answers** (33a, 2026-12-21, for #1915; design 379 records
them). The Health data rule's list does not change.

- **The run's id is the `Idempotency-Key`**, a ULID, and never in the body.
  The answer's `runId` is the canonical one and may differ.
- **Always sent:** `startedAt` (RFC 3339, UTC), `durationS`, `distanceM`,
  `externalId`. **Left out when unknown, never `null`:** `indoor`, `rpe`, and
  `lat` with `lng`, both or neither. So the point is one optional
  `StartPoint`, not two numbers.
- **`durationS` is elapsed time**, the end less the start in whole seconds,
  because the overlap rule reads the start plus the duration as the run's
  end. `WorkoutRecord` carries no duration of its own to be picked instead.
- **`rpe`** is the effort score rounded, 1 to 10; no score is no key.
- **A workout with no distance** opens with the rest filled in and the runner
  types it (owner, 2026-12-21). A candidate's distance is therefore optional,
  and the payload's `init` asks for one.
- **Overlap** needs some time in common and at least half of the shorter run,
  so a run of no length, or two that only touch, never match.
