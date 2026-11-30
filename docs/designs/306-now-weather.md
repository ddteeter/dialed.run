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
- **Conditions.** `currentConditions(lat, lng, at, fetchNow)` asks
  `fetchNow` for `at`, replacing `FRESH_BUCKETS` and
  `newestObservationAt`; both are deleted. A throw is caught and returns
  `undefined` (law 5). A provider failure is reported to Sentry with the
  viewer, and a spent budget is not reported. `conditionsAt` passes the
  fetch through, and `consensusAt` wires in `forecastFor(viewerId)`.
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
- Outside the lane's paths, each one an ask: `feed/consensus/consensus.ts`
  (wiring `forecastFor(viewerId)`), `dispatch/scheduled.ts` (the sweep
  step), `eslint/table-owners.ts` (`weather_forecasts: { owner: "weather" }`),
  `docs/contracts.md`, and the e2e seeders that put the viewer's reading
  in `weather_observations` at now (`e2e/conformance/feed-support.ts`,
  `e2e/feed/`).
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
- `test/weather/forecast-budget.test.ts`: `forecastFor(userId)` counts one
  `weather-runner` call on a miss, none on a hit, and refuses past
  `WEATHER_CALLS_PER_DAY`.
- `test/weather/forecast-sweep.test.ts`: ended hours go, while the current
  and future hours stay; the sweep is re-runnable and bounded.
- `test/weather/attach.test.ts`: a forecast row at a run's key is not
  attached as its observation.
- `test/feed/conditions.test.ts`:
  - "now" comes from the fetch;
  - a settled observation is not used;
  - a failure or spent budget gives `undefined`, and only the failure is
    reported;
  - a half-located viewer fetches nothing.
- The migration chain test covers `0001`. The feed journey and the feed-e2
  conformance spec seed `weather_forecasts`, which needs the e2e ask
  above. A demo video records the change.

## Issues

- Closes: #1167, #1354.
- Opens: none yet.

## Open questions

- **Should the compact line fetch?** It runs in the Following feed's SSR
  loader, so a miss would hold the feed's first paint for one provider
  round trip, and up to 10 s on a hang. The recommendation is a cache-only
  read for the line (a `peekForecast` beside the door). The line would then
  appear once anyone in the cell has opened Conditions that hour. The
  proposal proceeds with that unless the owner says the line fetches too.
- **The zone lookup** (`zone.ts`) could go through the same path and warm
  the cache, which would save one call when a runner saves a city and
  Conditions opens. That is not in this lane unless asked.
