# Design: 361 The Call, mounted on /call

> Wave 29, lane 29b. Issues #1150, #1152, #1153, #1154, #1177, and the
> checks for #1151, #1170, #1176. Round 69 (`docs/design-deltas/round-69.md`).

## Problem

The Call's screen is built in `call/screen` but nothing mounts it: `/call`
still draws K's teaser (`feed/consensus/components/CallLadder.tsx`). This
lane mounts it with Round 69's answers, so the tab goes live once,
complete (owner on #1150): C0b's card over YOUR COVERAGE below the
threshold, and above it C0's header (day pill, hour sheet, effort
segment, 366.2's line) over the Call, B2's runners block and YOUR
COVERAGE.

## Approach

**One read, in its own sub-module.** `call/tab/` (`callTab(userId, ask,
deps)`) composes the parts, behind its own door: call's parent door has
a budget of 0 (the module ratchet), so the read cannot sit in a file
beside it. `call/functions.ts`'s `callTabQuery` (GET, `requireUserId`,
input parsed by `call/ask`'s `callAskSchema`, a sub-module of its own so the route's search schema brings nothing of the screen into the client's entry chunk) calls it. In
order:

1. In parallel: the request's runner half (`call/request`'s
   `runnerHalfOf`: counted runs, worn pieces and the runner row in one
   batch, then the closet, which now hands back the pieces' names), the
   coverage ladder (`feed/consensus`), the runner's units and time zone.
2. Scored once with no forecast. Below the threshold that is the answer:
   C0b's view, the rungs, and whether the runner has given any verdict
   (`call/request`'s `hasAnyVerdict`, for 362's line). No provider call
   is spent on a Call the screen does not show.
3. Above it: resolve the hour (below), fetch its forecast at home
   (`homeConditions` over `weather`'s `forecastFor`; a failure is C0a
   and goes to Sentry as `call-forecast`), score, then `b2View`,
   `screenFacts`, `callReading`, and the runners block: the feed's
   consensus matched on the forecast's feels-like and precipitation
   (`yourConditionsConsensus` now takes a `MatchedOn`), kept only when
   matched (5+ runners). A failed match reports `call-runners` and
   draws nothing.

The result is plain data (`call/screen/view.ts`'s `CallTabView`). The
hour's words are made on the client from `day`, `at` and `isUtc`, which
the server has already put on the runner's clock, so no time is
formatted in the device's zone.

**The hour** (`call/tab/hour.ts`). The ask is search params on `/call`:
`day` (today, tomorrow), `at` ("now" or a quarter hour, "06:15") and
`effort` (EASY by default). Each param that fails its parse is dropped,
not an error. With no `at`, the runner's usual start: the median start
of their latest 20 counted runs, on their clock, to the nearest quarter
hour. With no `day`, today until that time has passed, else tomorrow.
"now" is today's current quarter hour. The Call asks for the hour that
contains the time, on UTC's hours, as the forecast cache keys them.

**The screen.** The route is glue: `call/screen`'s `CallTab` draws "The
Call" as a plain title (371.1) and then one of two states.

- Below the threshold: `CallScreen` (C0b's card), `CoverageRungs`, and
  "Log a run".
- Above it: `CallHeader` (the pill, which opens a `Sheet` with TODAY /
  TOMORROW, NOW, USUAL and another quarter hour, and "Make the call";
  the effort segment, a radio group of four in a joined track; 366.2's
  line), then
  `CallScreen` with its slots filled (the hour line, and
  `CallConditions` for B2's runners block), then `CoverageRungs`.

A pick asks the route to navigate with the new search, which reruns the
loader.

`CallLadder.tsx`, `ladder.ts`, `callLadderQuery` and CoverageBand's
`floor` (which only K read) go. The why-not answers take Round 69's
words in `evidence/words-data.ts`. 366.2's line reads the workout's step
from `EFFORT_WARMTH_C` in the runner's unit (5° C, 9° F) through the new
`differenceForms`, which scales a difference without the 32.

## Contract touches

- Schema: **none**. Bindings, queues, crons: **none**. No new route file.
- Screens: C0 header, C0a, C0b, B2 as mounted; K retired.
- Protected:
  - `test/architecture/verification-class.test.ts`: `callTabQuery` in
    (unconfirmed: it reads only the runner's own rows), `callLadderQuery`
    out.
  - `stryker.conf.json`: `!src/modules/call/functions.ts` on call's
    entry, as every module's `functions.ts` is negated.
  - `knip.json`: `eval/call/run.ts` as a production entry (owner,
    2026-12-07). Mounting the Call makes `call/` reachable in production,
    and the replay harness's door names were otherwise reported as
    unused. Tests now import the declaring file of a door name only they
    use.
  - `e2e/query-baseline.json` for `/call`.

## Test plan

- worker:
  - `test/call/tab/tab.test.ts`: each state, no forecast fetched below
    the threshold, verdicts given but none counted, a dropped run
    reported, the usual start's next hour, the hour asked, the runner's
    clock and unit, a failing forecast gives C0a, the runners block at
    five and absent at four.
  - `test/call/tab/hour.test.ts`: the median, the quarter-hour rounding,
    the latest 20, now, today against tomorrow, the night the clocks go
    forward, a half-hour zone.
  - `test/call/ask/ask.test.ts` and `test/call/screen/tab-words.test.ts`.
- ui: `test/call/screen/call-tab.dom.test.tsx`: the plain title and the
  one h1 in both states, each state's order, the pill, the segment's
  pressed effort, the °C/°F line, the hour sheet's picks, the rungs and
  the runners block, with axe.
- e2e: the journey that visits `/call` gains a seeded runner over the
  threshold; transcripts re-recorded; the a11y sweep covers both
  states. Playwright because the loader, search params and sheet only
  meet in the running app.

## Issues

- Closes: #1150, #1152, #1153, #1154, #1177, #1151, #1170, #1176.
- Opens: whatever the questions below defer.

## Questions, answered

1. (owner, 2026-12-07, on #1152) The left-out answer names the piece:
   "Your runs in this band don't call for the {name}."
2. (coordinator, 2026-12-07) C0b's line stays 362's as built; Round 71
   ask 427 (#1696).
3. (coordinator) The hour sheet holds TODAY / TOMORROW, NOW (today
   only), USUAL and another quarter hour, then "Make the call"; Round 71
   ask 428 (#1697).
4. (coordinator) YOUR COVERAGE keeps its Visual Crossing credit: D-144
   is law. Round 71 ask 429 (#1698) places it.
