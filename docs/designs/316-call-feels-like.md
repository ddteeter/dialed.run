# Design: 316 the Call reads on feels-like

> Sprint lane 316, building Design's R65·378 (#1307) on the Call's screen
> (design 302) and its evidence (design 280).

## Problem

The owner ruled that one temperature means one thing across the picker and
the Call: the picker filters on feels-like (#1256). R65·378 rules that every
Call range and count is feels-like, and that the Call's reading is "Feels
36° damp" at TYPE.lead, then "AIR 41°" in MONO.xs ink-2; feels leads
wherever both show. Bands carry no "feels" word; sentences do ("at feels
32–41°").

## What already holds

- The scorer bands and counts on feels-like: a run's band is the
  `bandFloorC` of its `judgedFeelsLikeC` at its effort, the Call's band is
  the forecast's `feelsLikeC` at the Call's effort, and cohort cells are
  feels-like bands. No engine change.
- Band lines name no "feels": `DIALED [8 OF 9] · [32–41°]`.
- The "…in this band." sentences name no range, so they carry no "feels".

## Approach

1. **The reading** (new): `callReading(conditions, units)` in
   `call/evidence/reading.ts`, through the evidence door. It reads the
   request's `CallConditions`, an existing contract type, and returns
   `{ feels: Line; air: Line }`, or nothing with no forecast. It is built
   with `measuredLine`: "Feels 36° damp" (the precip word is
   `precipClassOf`'s, the picker's) and "Air 41°" (the word `air` in the
   words table, `board`, R65·378), said "Feels like 36 degrees, damp" and
   "Air, 41 degrees". `CallResult` holds no temperature, so the result
   does not change. The route that mounts the screen passes the request's
   conditions (added to #1322).
2. **The screen**: `CallScreen` takes `reading?`. `CallReading` draws it
   under the heading's chip or borrowed field, in one row that wraps at
   its baseline: feels at `text-lead` bold, then AIR in `Mono` xs
   `text-quiet` (the board's ink-2 is `--quiet`). The no-forecast state
   draws none. The row ends with the compact weather credit
   (`WeatherAttribution isCompact`, D-144), pending Q5.
3. **The one sentence that names a range** (pending Q2b): the borrowed
   body goes from "You've logged 0 runs in 32–41°." to "…at feels
   32–41°.", said "at feels like 32 to 41 degrees".

## Contract touches

- Schema changes needed: **none**. `CallResult`, `CallConditions`,
  `docs/contracts.md` and zod schemas are unchanged.
- New route files: **none**. New bindings/queues/crons: **none**
- Screens: B2, C1b (R65·378). No route mounts the Call (#1322), so there
  is no journey and no demo video.

## Test plan

All vitest; there is no route, so no Playwright.

- `test/call/evidence/reading.test.ts` (worker): °F and °C, each precip
  class, the shown and said forms, nothing with no forecast.
- `test/call/evidence/words.test.ts`: `air` listed with the board's copy.
- `test/call/evidence/header.test.ts`, `test/call/wiring/evidence.test.ts`:
  the borrowed body's new wording.
- `test/call/screen/call-screen.dom.test.tsx` (ui): the reading's order
  (feels before air) and classes, its said forms, the credit, its absence
  with no reading and in the no-forecast state, and its place after the
  chip.

## Issues

- Closes: #1307. Adds to #1322 (a comment): the route passes `reading`.
- Opens: #1434 (Design ask): the reading on a borrowed Call, and its credit.

## Open questions

Put to the owner through the coordinator on 2026-12-01; built on the
recommendation until answered.

- **Q2a, said forms**: "Feels like 36 degrees, damp" and "Air, 41
  degrees", by `measuredLine`'s convention. Recommend: as built.
- **Q2b, the borrowed sentence**: "at feels {band}". Recommend: as built.
- **Q3, the board's "You've dialed this 8 of 9 times at feels 32–41°."**:
  no engine sentence says it today. Recommend: read it as an illustration
  of the "feels" word and add no sentence here.
- **Q4, the band on a hard hour**: lines show the band at effort, where
  the counts were counted, so a workout's reading of "Feels 36°" can sit
  over "41–50°" lines. Recommend: keep it; the hour line names the effort.
- **Q5, the weather credit** beside the reading (D-144), which the board
  does not draw. Recommend: the compact credit, last in the reading's row.
