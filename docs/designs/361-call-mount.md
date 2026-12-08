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

**One read, behind call's door.** `call/tab.ts` (`callTab(userId, ask,
deps)`) composes the parts and is what `call/functions.ts`'s
`callTabQuery` (GET, `requireUserId`, input parsed in `call/inputs.ts`)
calls. In order:

1. In parallel: the request's runner half (`call/request`'s new
   `callBaseFor`: runs, worn pieces, runner row, closet, and the pieces'
   names from `closet/pieces`, the read it already makes), the coverage
   ladder (`feed/consensus`), the runner's units and time zone.
2. Below the threshold: score with no forecast (no provider call is
   spent on a Call the screen will not show) and return C0b's view.
3. Above it: resolve the hour (below), fetch its forecast at home
   (`homeConditions` over `weather`'s `forecastFor`, reporting to
   Sentry), score, then `b2View`, `screenFacts`, `callReading`, and the
   runners block: the feed's consensus matched on the forecast's
   feels-like and precipitation, kept only when matched (5+ runners).

The result is plain data; the hour line's words ("TOMORROW · 6:15 AM ·
EASY") are formatted on the server in the runner's zone, so the client
never formats a time.

**The hour.** The ask is search params on `/call`: `day` (today,
tomorrow), `at` (a quarter hour, "06:15") and `effort` (EASY default).
With no `at`, the runner's usual start, the median start of their last
20 counted runs to the quarter hour (the Call Epic's rule, read from the
request's history at no cost); with no `day`, the next time that hour
comes. The Call asks for the hour containing it.

**The screen.** `routes/call/index.tsx` draws "The Call" as a plain
title (371.1), then `CallScreen` with its slots filled: the header
(`call/screen`'s new `CallHeader`: the pill, which opens a `Sheet` with
TODAY / TOMORROW and the time; the effort segment as links that keep the
other params; the effort line), the hour line, and the feed's new
`CallConditions` block. YOUR COVERAGE is the feed's new `CoverageRungs`
(band and count per rung, nothing else), under the Call or under C0b's
card, then "Log a run" below the threshold.

`CallLadder.tsx`, `callLadderQuery` and the ladder fields only K read
go. Why-not answers take Round 69's words in `evidence/words-data.ts`.
366.2's line reads the workout's step from `EFFORT_WARMTH_C` in the
runner's unit (5° C, 9° F).

## Contract touches

- Schema: **none**. Bindings, queues, crons: **none**. No new route file.
- Screens: C0 header, C0a, C0b, B2, C1b as mounted; K retired.
- Protected: `test/architecture/verification-class.test.ts` (one row in,
  `callLadderQuery`'s out); `stryker.conf.json` only if a new entry is
  needed; `e2e/query-baseline.json` for `/call`.

## Test plan

- worker: `test/call/tab.test.ts` (each state, no forecast fetched below
  the threshold, a failing forecast gives C0a, the runners block absent
  under 5, the usual hour, the day rollover across the zone's midnight),
  `test/call/inputs.test.ts`, statement counts in a scaling test.
- ui: `call-header.dom.test.tsx` (pill names the hour, the sheet, the
  segment's chosen effort, the °C/°F line), `coverage-rungs.dom.test.tsx`,
  `call-conditions.dom.test.tsx`, a route composition test of the title
  and the one h1.
- e2e: the existing journey that visits `/call` gains a seeded runner
  over the threshold; transcripts re-recorded; the a11y sweep covers both
  states. Playwright because the loader, search params and sheet only
  meet in the running app.

## Issues

- Closes: #1150, #1152, #1153, #1154, #1177, #1151, #1170, #1176.
- Opens: whatever the questions below defer.

## Open questions

1. (owner) #1152's left-out answer, "don't call for a vest", takes the
   piece's name: "a {name}" breaks on plurals ("a liner gloves").
2. (design) C0b's card on the Round 69 board reads "Runs without a
   verdict, or with no weather, don't count." where 362's line is built.
3. (design) The hour sheet's contents: Round 69 names TODAY / TOMORROW;
   proceeding on C1a's WHEN row less the place (NOW, USUAL, a time).
4. (design) YOUR COVERAGE keeps its Visual Crossing credit (D-144) though
   the board draws none.
