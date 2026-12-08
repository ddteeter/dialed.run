/**
 * Public API (docs/tasks/103-weather.md). `attachObservation` and
 * `recordManualObservation` are two of the packet's four. The third,
 * `forecast`, comes back through this door as `forecastFor` (design 306):
 * bound to a runner's budget, so no caller reaches the provider uncounted.
 * The fourth, `WeatherAttribution`, moved to `src/ui/` in task 115 — it is
 * a presentational anchor with no weather dependency, and reaching it
 * through this barrel pulled `cloudflare:workers` into the client bundle.
 * See that file's own note. `manualReadingsForRuns`/`observationsForRuns` are
 * added because lane 104's packet expects a conditions read API and this is the
 * only module allowed to touch `dialed-weather` (docs/architecture.md).
 * `retryPendingWeather` is exported solely so `modules/dispatch/scheduled.ts` —
 * a different module — can reach it through this barrel per
 * dependency-cruiser's index-only cross-module rule; it is an infra entry
 * point, not a domain one.
 */
export {
  attachObservation,
  recordManualObservation,
  retryPendingWeather,
} from "./attach";
// Seasonal normals, for onboarding's starter list (O3). See ./normals for
// why this one is not cached.
export { climateNormalsFor } from "./normals";
// The cities a typed place could be — E2-lite's typed city (#967). See
// ./cities.
export { findCities } from "./cities";
// The zone a place is in, for the profile's cached zone (design 142).
export { timeZoneAtFor } from "./zone";
// Each runner's day's budget of provider calls (SA-M13): whether a refusal
// was the budget rather than the provider.
export { isWeatherBudgetSpent } from "./budget";
// The outbox handler for a deleted run's band, which `feed`'s run delete
// owes (C1): this module is the only one that writes `dialed-weather`.
export { manualConditionsHandler } from "./store";
// The account purge's band step (ACC-9), so `account` touches no weather
// table (design 173).
export { forgetManualBands } from "./store";
export { manualReadingsForRuns, observationsForRuns } from "./read";
export { conditionsForRuns } from "./run-conditions";
export type { WeatherReading } from "./read";
// The reading for a place now or an hour to come, from its own cache and
// counted against the runner's budget (design 306), and the hourly sweep
// of the hours that have ended, for `dispatch`'s `weather-retry` step.
export { forecastFor, sweepForecasts } from "./forecast";
export type { ForecastFetch } from "./forecast";
