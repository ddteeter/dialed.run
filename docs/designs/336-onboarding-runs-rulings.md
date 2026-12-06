# Design: 336 onboarding-runs-rulings

## Problem

A runner who skips onboarding's optional steps hits dead ends and wrong
words. With an empty closet, A2 has no way to add a piece (#1106). A2 says
"No weather on this run" while the weather is still on its way (#1107).
Every time is shown in UTC when the runner has no place (#1110). R blames
the weather for a run that never had a place, and offers no way out
(#1111). O1's submit says "Start running" two steps before onboarding ends
(#1113). A3's warm and cold chips also flag shoes and socks (#1115).

## Approach

- **#1106, Round 22 Coverage.** An empty closet gets "+ Add a piece"
  only (the board's chip, in the words the closet and F use now: the
  owner, 2026-12-05). It opens F in a sheet, and a save returns to
  A2 with the new piece in the kit. F draws a page today (an h1, the back
  link, the bell, the desk rail), so `AddPiece` and `GarmentForm` take a
  sheet framing: the sheet's title is the heading, with no back link, no
  bell and no rail. The closet's `AddPieceInSheet` draws F in its sheet,
  titled by F's heading; A2's route wires closet's existing server functions,
  and after a save it reloads the context so the piece is there, picked.
- **#1107, Round 62 · 351.** `AttachContext` gains `isWeatherPending`:
  no conditions yet and the run's `weather_status` is `pending`. While it is
  pending, MOST LIKELY reads "Suggestion comes with the weather · usually
  under a minute.", and A2 polls `attachContextQuery` (TanStack Query,
  in a `ScopedQueries` client that UploadForm now shares) every 10 s for
  at most 3 min. When conditions
  land, the context swaps in place, so the filter chip, the sub-line and
  the matches arrive with them, and the suggestion is fetched. "No weather
  on this run, so no suggestion." shows only for `failed` or `none`.
- **#1110, owner, 2026-11-26 and 2026-12-05 (on the issue).** A head
  script (`lib/browser/time-zone.ts`, beside the theme's) writes the
  device's zone to a cookie, kept a year, on every page view.
  `viewerZone` reads the place's zone, else the request's cookie (parsed
  with `isTimeZone`), else none, which still prints " UTC" (Round 62 N2).
  The Worker entry opens one scope per request holding the cookie's zone
  (`notifications/device-zone.ts`, an AsyncLocalStorage, as the D1
  session is scoped), so no server function carries it down, and work
  with no request reads none. The Desk-sent deletion link and an age
  closure's email keep a place-only read (`homeZoneOnly`), because the
  operator's browser is not the runner's. `runnerTimeZone` (the reminder consumer, the queues)
  is unchanged: no browser is behind those calls. The privacy policy
  gains the owner's line.
- **#1111, Round 62 · 354.** A run with no place reads "No place on this
  run, so no weather came." with "Set conditions ›" and "Add where you
  run" (to `/onboarding/settings/calibration`, U1's How you run).
  `canSetConditions` becomes `failed` alone. A new `canRetryWeather` keeps
  the coordinates check, for Try again and its server guard. R2b hides Try
  again without coordinates. `recordManualObservation` stores a band for a
  run without coordinates, with no cache-cell check: a band is keyed by
  the run. It is stored `source='manual'`, so it stays out of consensus
  and totals.
- **#1113, the Onboarding board's O1.** The submit is "Next". Settings ›
  How you run keeps "Save".
- **#1115, Round 62 · 352.** `suggestChips` takes each garment's UI
  group. Only the groups that set warmth carry a flag chip:
  `uiGroupSetsWarmth` in `lib/contracts/garments.ts`, a table over every
  UI group, so a new group has to decide. **Guess (Design 404, #1567):** a dialed
  verdict's one chip takes the same filter.

## Contract touches

- Schema changes: **none**. New bindings, queues or crons: **none**. New
  routes: **none**. New server functions: **none**.
- A new cookie, set in the browser (see the privacy policy).
- Screens: A2, A3, R, R2b, O1, and every own time the zone change reaches.
  Design deltas: `docs/design-deltas/336-onboarding-runs-rulings.md`.

## Test plan

- `test/feed/chips.test.ts` (worker): warm and cold never suggest shoes or
  socks; dialed takes the same filter; the derived set is pinned to
  `uiGroups`.
- `test/feed/attach-context.test.ts` (worker): `weather` for pending,
  attached, failed and indoor runs.
- AttachKit and KitPicker dom tests (ui): the pending line; the swap when
  a poll returns conditions; the poll stops; the empty closet draws only
  the add chip, and a save picks the new piece.
- `test/notifications/viewer-zone.test.ts` (worker): place wins, then the
  cookie, then none; a cookie `Intl` refuses is none. `homeZoneOnly`
  ignores the cookie.
- `test/lib/time-zone.browser.test.ts` (browser): the script writes the
  zone cookie, with the theme test's shape.
- `test/runs` worker tests: `canSetConditions` and `canRetryWeather`; a
  band on a run with no place; Try again refused without coordinates.
  ConditionsRow and SetConditionsSheet dom tests for the no-place row.
- CalibrateForm dom test: "Next" on O1, "Save" in settings.
- e2e: the journeys that press "Start running" change to "Next"; the
  transcripts are regenerated. The demo records A2 with an empty closet,
  A2 pending, and R with no place (seeded).

## Issues

- Closes: #1106, #1107, #1110, #1111, #1113, #1115.
- Deferred: #1567 and #1568 (Design 404 and 405, Round 69).

## Open questions

- Design 404 (#1567, Round 69): does a dialed verdict's chip take the
  layer filter? Built on the guess: yes.
- Design 405 (#1568, Round 69): to meet "no shift", the pending line is
  drawn in the waiting card's frame, so swapping it for "Checking what you
  wore at 41°" keeps the height. When polling stops, the line stays.
  Built on the guess.
- Ownership: the coordinator granted closet's AddPiece and GarmentForm,
  `recordManualObservation` (27c rebases or I do, line-disjoint), the
  notifications and account zone reads, and the privacy policy
  (2026-12-05).
