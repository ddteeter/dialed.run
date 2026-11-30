# Design: 306 a "now" weather path, and Conditions on it

## Problem

The Conditions tab and the Following feed's compact line match on the
viewer's conditions now, read from the observation cache's current and
previous hour. Since D-156 that cache only ever holds hours that settled two
hours ago, so the read finds nothing and every runner sees "No weather yet"
(#1354). The owner ruled (2026-11-30) that Conditions gets a real "now"
reading from #1167's path, which is a cache of its own, kept apart from the
observation cache and counted against the runner's budget. There is no
stopgap.

## Approach

- **A new table, `weather_forecasts`**, in the weather database. It holds
  one reading per cell and hour, for the current hour or a future one:
  `lat_r`, `lng_r`, `hour_bucket` (the same 2dp/hour-floor key as
  `cacheKeyFor`), `temp_c`, `feels_like_c`, `humidity`, `wind_kph`,
  `precip_mm`, `condition`, `time_zone` (nullable), and `fetched_at`.
  Primary key `(lat_r, lng_r, hour_bucket)`, plus an index on `hour_bucket`
  for the sweep. It has no id and no `source`: the only writer is the
  provider. `attach.ts`, the run conditions and every aggregate keep
  reading `weather_observations` only, and nothing in this design reads a
  forecast row as an observation.
- **The refresh rule.** A row is served while `fetched_at` is under an hour
  old (`FORECAST_MAX_AGE_S = 3600`). Otherwise the provider is asked once,
  for the moment `at`, and the row is overwritten with
  `ON CONFLICT DO UPDATE … WHERE excluded.fetched_at > fetched_at`, so a
  late write never replaces a newer one. For "now", the key moves to the
  next hour before a row ages out, so every cell costs one provider call
  per clock hour, and that call serves every runner in the cell. When two
  runners miss at the same moment, both fetch and both are charged. A
  claim row would stop that, but the loser would then have to wait (a
  retry loop, law 3) or be shown nothing, which is worse than a rare
  second call.
- **The budget.** `forecast(lat, lng, at, spend)` in
  `weather/forecast.ts` becomes the path. It reads the row and returns it
  on a hit, which costs nothing. On a miss it runs `spend()`, then the
  provider (its 10 s timeout and zod parse are already in
  `provider/visual-crossing.ts`, law 4), then the write. `spend` is now
  required, so nothing reaches the provider uncounted. The door is
  `forecastFor(userId)` in the barrel, built like `timeZoneAtFor`. It
  returns `(lat, lng, at) => Promise<WeatherObservation>`, which is the
  Call's `ForecastFetch` shape, so the Call lane can pass it later
  without changes here. The door throws `WeatherBudgetSpentError` or
  `WeatherUnavailableError`, and the caller degrades.
- **What happens to `forecast()`.** It is repointed at the new table rather
  than retired, because it is the path. It stops reading and writing
  `weather_observations`. (Nothing in `src/` calls it today: #1163 moved
  the zone lookup to the provider directly.)
- **Conditions.** `currentConditions(lat, lng, at, now)` asks
  `now.fetch` for `at`, replacing `FRESH_BUCKETS` and
  `newestObservationAt`; both are deleted. A throw is caught and returns
  `undefined` (law 5). A provider failure is reported to Sentry with the
  viewer, and a spent budget is not reported. `conditionsAt` passes the
  reading through, and `consensusAt` wires in `nowReadingFor(viewerId)`,
  which is `forecastFor(viewerId)` plus the report.
- **The compact line loads late** (owner, 2026-11-30). The Following
  feed's loader no longer awaits it: `feedConditionsQuery` answers the
  saved place only, and a new `compactConditionsQuery` answers the line.
  The loader hands its promise over unawaited (`lineOrNothing`, which
  never rejects), TanStack Start streams it, and `LateCompactConditions`
  draws it under `Suspense` when it settles, or nothing. There is no
  placeholder and no new wording; how the line enters is a Design ask.
  `compactConditions` reads the place and the consensus inside one
  `try`, so any failure is reported and draws no line.
- **The credit (R-179)** is heard once per feed, on the first post with a
  provider's reading, so it never waits on the late line. The line's
  credit is drawn and unheard, except when no post has a reading, and
  then the line's is the one heard.
- **What the runner sees.** While the fetch is in flight, the tab shows its
  existing "Finding weather" state (`aria-busy`). A miss now adds one
  provider round trip to that wait, up to the 10 s timeout. A failure or a
  spent budget gives `undefined`, which the tab already shows as "No
  weather yet", and the compact line is left out. "Didn't load" stays
  reserved for the server function itself failing. No new wording.
- **Cleanup.** `sweepForecasts()` deletes rows whose hour has ended
  (`hour_bucket < nowBucket`), in bounded batches through
  `deleteInBatches`. It is re-runnable (law 1) because a second pass finds
  nothing. It is one more step in the existing hourly `weather-retry` list,
  so no new cron is needed.
- **The migration** is weather `0001_add_weather_forecasts`: one new table
  and one index. It is additive (expand only), with nothing to contract
  and no existing table touched, so it is safe after the first deploy.
- **The diagram.** `flows/feed.c4`'s step "reads the newest cached
  observation, from this hour or the last" becomes the forecast path. Its
  note "It never calls the weather provider" becomes the refresh rule and
  the budget.

## Contract touches

- Schema: **new table `weather_forecasts` + index (STOP for review)**.
  `docs/contracts.md` §dialed-weather gains its lines.
- New bindings/queues/crons: **none**. The sweep runs inside the existing
  `weather-retry` cron.
- Outside the lane's paths, each granted by the coordinator:
  `feed/consensus/consensus.ts` and `compact-conditions.ts`,
  `dispatch/scheduled.ts` (the sweep step), `eslint/table-owners.ts`,
  `docs/contracts.md`, the e2e seeders (`e2e/conformance/feed-support.ts`,
  `e2e/feed/`), the feed route, `Feed.tsx`, `CompactConditions.tsx`,
  `feed/functions.ts` and the new server function's row in
  `test/architecture/verification-class.test.ts` (`unconfirmed`, like
  `feedConditionsQuery`).
- Screens: Conditions (E2-lite) and the E1 compact line. The behaviour
  changes, and the look does not.

## Test plan

All `worker` vitest unless marked.

- `test/weather/forecast.test.ts` (rewritten):
  - a miss writes `weather_forecasts` and leaves `weather_observations`
    empty;
  - an observation row at the same key is never served;
  - a hit within the hour calls neither the provider nor `spend`;
  - a row an hour old is fetched again and overwritten;
  - an older write never replaces a newer row;
  - a spent budget throws before any fetch;
  - a provider failure throws and writes nothing.
- `test/weather/budget.test.ts`: `forecastFor(userId)` counts one
  `weather-runner` call on a miss, none on a hit, and refuses past
  `WEATHER_CALLS_PER_DAY`.
- `test/weather/forecast.test.ts`, `sweepForecasts`: ended hours go, while
  the current and future hours stay; the sweep is re-runnable and bounded.
  `test/dispatch/scheduled.test.ts`: the hourly firing runs it.
- `test/weather/attach.test.ts`: a forecast row at a run's key is not
  attached as its observation.
- `test/feed/conditions.test.ts`:
  - "now" comes from the fetch;
  - a settled observation is not used;
  - a failure or spent budget gives `undefined`, and only the failure is
    reported;
  - a half-located viewer fetches nothing.
- `test/feed/consensus.test.ts`: the line at the saved place, a failure
  reported and never rejected.
- `test/modules/feed.dom.test.tsx` (`ui`): the posts draw before the line,
  the line fills in when it settles, and the credit is heard once in both
  cases (a post with a reading, or none).
- The migration chain test covers `0001`. The feed journey and the feed-e2
  conformance spec seed `weather_forecasts`, which needs the e2e ask
  above. A demo video records the change.

## Issues

- Closes: #1167, #1354.
- Opens: none yet.

## Decisions

- **Schema approved as designed** (owner, 2026-11-30): `weather_forecasts`
  in weather migration 0001, the one-hour refresh with the newer-wins
  upsert, the miss charging the budget first, the sweep in the existing
  `weather-retry` cron, and `forecast()` repointed behind `forecastFor`.
- **The compact line fetches, late** (owner, 2026-11-30): not cache-only.
  The feed loader streams it rather than awaiting it.
- **The zone lookup** stays out of this lane (owner, 2026-11-30).

## Open questions

- How the late line enters is with Design; it appears when ready until
  that ruling lands.
