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
   with `measuredLine`: "Feels 36° damp" (the precip class in the app's
   sky words, `PRECIP_WORD`, so a wet hour reads "rain") and "Air 41°"
   (the word `air` in the
   words table, `board`, R65·378), said "Feels like 36 degrees, damp" and
   "Air, 41 degrees". `CallResult` holds no temperature, so the result
   does not change. The route that mounts the screen passes the request's
   conditions (added to #1322).
2. **The screen**: `CallScreen` takes `reading?`. `CallReading` draws it
   under the heading's chip or borrowed field, in one row that wraps at
   its baseline: feels at `text-lead` bold, then AIR in `Mono` xs
   `text-quiet` (the board's ink-2 is `--quiet`). The no-forecast state
   draws none. The row ends with the compact weather credit
   (`WeatherAttribution isCompact`, D-144; its place is Design's, #1434).
3. **The one sentence that names a range**: the borrowed
   body goes from "You've logged 0 runs in 32–41°." to "…at feels
   32–41°.", said "at feels like 32 to 41 degrees".
4. **One table of precip words**: the feed's `PRECIP_WORD` (dry, damp,
   rain) moves from `ConditionsTab.tsx` beside `precipClassOf` in
   `lib/contracts/temperature.ts`, pinned there. The reading and the feed
   both read it; `ConditionsTab` only swaps its import.

## Contract touches

- Schema changes needed: **none**. `CallResult`, `CallConditions`,
  `docs/contracts.md` and zod schemas are unchanged.
- New route files: **none**. New bindings/queues/crons: **none**
- Screens: B2, C1b (R65·378). No route mounts the Call (#1322), so there
  is no journey and no demo video.

## Test plan

All vitest; there is no route, so no Playwright.

- `test/call/evidence/reading.test.ts` (worker): °F and °C, each precip
  class ("rain" for wet), the shown and said forms, nothing with no
  forecast.
- `test/lib/temperature.test.ts`: `PRECIP_WORD` pinned, one word a class.
- `test/call/evidence/words.test.ts`: `air` listed with the board's copy.
- `test/call/evidence/header.test.ts`, `test/call/wiring/evidence.test.ts`:
  the borrowed body's new wording.
- `test/call/screen/call-reading.dom.test.tsx` (ui): the reading's order
  (feels before air) and classes, its said forms, the credit, its absence
  with no reading and in the no-forecast state, and its place after the
  chip.

## Issues

- Closes: #1307. Adds to #1322 (a comment): the route passes `reading`.
- Opens: #1434 (Design ask): the reading on a borrowed Call, and its credit.

## Owner decisions

Put to the owner through the coordinator; answered on 2026-12-01.

- **Said forms** (Q2a): "Feels like 36 degrees, damp" and "Air, 41
  degrees". Approved (owner, 2026-12-01).
- **The borrowed sentence** (Q2b): "at feels 32–41°", said "at feels like
  32 to 41 degrees". Approved (owner, 2026-12-01).
- **The board's "You've dialed this 8 of 9 times at feels 32–41°."** (Q3):
  an illustration of the "feels" word; no new sentence (owner, 2026-12-01).
- **The band on a hard hour** (Q4): lines keep the band at effort, where
  the counts were counted (owner, 2026-12-01).
- **The weather credit** (Q5): kept beside the reading; Design confirms
  its place in #1434 (owner, 2026-12-01).
- **A wet hour reads "rain"**, not "wet": one shared table of the app's
  sky words, dry/damp/rain (owner, 2026-12-01).
