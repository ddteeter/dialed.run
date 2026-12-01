# Design: 303 the Call's request, from the app's data

> Sprint lane A7 of Epic 200 (#1102). Built on the integrated stack (design
> 300).

## Problem

The scorer takes a `CallRequest`, and only tests and the replay harness
build one, from seeded personas. Nothing turns a runner's own runs, closet
and profile into a request, so no screen and no acceptance spec can ask for
a Call. This lane builds that read. It ships no route and no screen.

## Approach

A new sub-module, `src/modules/call/request/`, behind its own door:

- `callRequestFor(runnerId, { hourStart, effort, conditions }, { report })`
  returns the `CallRequest`. The hour, the effort and the conditions are
  arguments; it reads no clock and writes nothing. `report` (`RequestDeps`)
  is told of each counted run left out because its copy fails its parse.
- `homeConditions(runnerId, hourStart, { fetch, report })` returns the
  `CallConditions` for the runner's home place. No place, or a fetch that
  throws, is `{ kind: "none" }`, never an error (law 5); what it threw goes
  to `report` (law 7). The fetch is an argument: see question 2.

One file per read:

- `history.ts`: one statement over `run_conditions` (the copy of each run's
  judged conditions, D-175), joined to the run (start, effort), its entry,
  the entry's items (flag) and each item's garment (category and layer, for
  `uiGroupFor`). A run counts when its copy holds a verdict and settled
  weather. Typed-weather runs count (#1103 Q3), private runs count, and
  nothing reads the audience. `judged_feels_like_c` is the schema's own
  column, pinned to `judgedFeelsLikeC` by an existing test, so nothing is
  restated. Rows are parsed with zod, newest run first.
- `closet.ts`: `listItems` from closet's door, so a piece's group and
  estimate are the ones the closet shows (product defaults merged).
  Retired pieces are left out of the closet and stay in history's `worn`.
  A worn piece whose garment row is gone is dropped from that run.
- `runner.ts`: `thermal_level` and the home place from `user_profiles`.
  `climateZone` is absent: nothing assigns one (question 3).
- `cohort.ts`: the one place that says a request carries no cells. The
  cells table and the rollup are hard stops (design 194).
- `conditions.ts`, `build.ts`, `index.ts`.

History and the runner's row are one `db.batch()`, so one snapshot. The
closet is a second read: a piece deleted between the two is dropped from
`worn` for that request, and a run saved between them is in the next one.

The copy in core is the only source of a run's conditions. The request
never calls `weatherDb()`: only `modules/weather` may
(`test/architecture/weather-tables.test.ts`).

Cross-module imports, to re-point when design 261's doors land: `listItems`
from `closet`. Tables read directly, each another module's: `run_conditions`,
`runs`, `outfit_entries`, `outfit_entry_items`, `wardrobe_items`,
`user_profiles`.

## Contract touches

- Schema changes needed: **none**. New route files: **none**
- New bindings/queues/crons: **none**. Screens implemented: **none**
- `call/contract`, `scorer/`, `evidence/`, `replay/`: untouched

## Test plan

All vitest `worker`, real D1, under `test/call/request/`; no Playwright
(no screen, no server hop).

- `history.test.ts`: two runners; a run with no verdict; a verdict with no
  settled weather; a typed-weather run on a logged-by-hand run and the
  reverse; a private run; a retired piece; two pieces of one group; a run
  with no pieces; a flag; an orphaned item; effort; order (ids that sort
  against it); a copy row that fails its parse (a verdict off the scale,
  half its weather, no source) left out of the history and reported by
  its id and failing fields, with the Call built from the rest (owner,
  2026-11-27). The report goes through `RequestDeps { report }`,
  `callRequestFor`'s third argument, as `homeConditions` takes
  `ForecastDeps`.
- `closet.test.ts`, `runner.test.ts`, `cohort.test.ts`, `conditions.test.ts`:
  every branch, and the level 0 that a falsy check would lose.
- `build.test.ts`: the whole request, and its count equal to the coverage
  ladder's for the same runner (`coverageLadder`, feed's door).
- `request.scaling.test.ts`: 1 and 25 judged runs cost the same five
  statements, and none in the weather database.
- `end-to-end.test.ts`: a runner seeded through onboarding's, closet's,
  runs', weather's and feed's services, scored by the real scorer: below
  the threshold, and past it with a flagged piece.

## Issues

- Closes: none. Opens: none; the questions it raised are on #1164,
  #1163, #1167, #1168 and #1169.

## Owner decisions

What reading the app's own data into a `CallRequest` raised, numbered as the
lane asked them. Each is something another module, the schema or the owner
settles; where it is still open, its issue is named.

1. **The ladder and the Call count a verdict at different moments.** The
   ladder (`coverageLadder`) counts a verdict once its run's first hour is
   in the weather cache, over the runner's last 200 entries; the request
   reads the copy in core (`run_conditions`, D-175), which holds a run once
   every hour of it has settled (D-156). For a few hours after a run the
   two can differ by one; for settled runs inside the ladder's window they
   agree, and a test pins it. The Call stays on the copy, so it learns only
   from settled weather and reads what the cohort rollup will count. Open
   as #1164, decided with the wiring.
2. **`weather.forecast()` is not yet fit for the Call.** It writes what it
   fetches into the shared observation cache, and its daily budget has no
   door outside `weather`. `homeConditions` takes the fetch as an argument,
   imports nothing from `weather`, and answers no forecast when there is no
   place or the fetch throws, which goes to the caller's `report`. The
   cache half was #1163; a forecast path the Call can use is #1167.
3. **Nothing assigns a climate zone.** Parked with the cohort cells table,
   as design 279's Q9 is. `runner.climateZone` is absent on every request,
   and a test pins it.
4. **The closet's door reads more than the Call needs.** `listItems` also
   runs `computeUserPerformance`, a second read of the runner's history the
   Call does not use. It stays, through closet's door, so the estimate is
   the closet's own; a lighter door is #1168.
5. **The history has no cap.** Measured on local D1 with five pieces worn
   on every run: five statements whatever the history, in three round
   trips, and about 33 rows read for each judged run (20 by the request's
   two history statements, 13 by the closet's record scan).
   `test/call/request/request.scaling.test.ts` pins the statements. No cap
   until a runner's history is large enough to matter, then an index and a
   cap together: #1169.
6. **The group a piece was worn as is the group it has today** (owner,
   2026-11-27): as built. Nothing stores a piece's group with the run, so
   re-filing a garment moves its past wears with it.
7. **Two new readers of runner tables** (owner, 2026-11-27): both rows are
   `own` in `test/architecture/system-account.test.ts`, in a commit of their
   own. Each reads only rows whose `user_id` is the runner the request is
   built for, as `feed/conditions/own-history.ts` does. The file is a
   protected path, so the PR needs the owner's label.

And one the owner ruled after a read-only review of the stack (2026-11-27,
#1102): **a counted run whose copy fails its parse** is left out of the
history and reported by its run id and failing fields, never their values,
and the Call is built from the rest. The seam is `RequestDeps { report }`,
`callRequestFor`'s third argument.
