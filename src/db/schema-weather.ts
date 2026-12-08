/**
dialed-weather schema (isolated DB — see docs/architecture.md).
*/
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { manualSkies } from "../lib/contracts";

export const weatherObservations = /*#__PURE__*/ sqliteTable(
  "weather_observations",
  {
    id: text("id").primaryKey(),
    // No run id (C1, decision 16): a cache row answers for everyone who
    // ran in its cell that hour, and one naming a run outlived the run.
    latR: real("lat_r").notNull(),
    lngR: real("lng_r").notNull(),
    hourBucket: integer("hour_bucket").notNull(),
    tempC: real("temp_c").notNull(),
    feelsLikeC: real("feels_like_c").notNull(),
    humidity: real("humidity").notNull(),
    windKph: real("wind_kph").notNull(),
    precipMm: real("precip_mm").notNull(),
    condition: text("condition").notNull(),
    // Real observations only: a band a runner sets lives in manual_conditions,
    // and no manual cache row was ever deployed. "manual" left this enum with
    // the owner's approval (2026-09-26, task 129); a TS enum, so no SQL moved.
    source: text("source", { enum: ["visualcrossing"] }).notNull(),
    fetchedAt: integer("fetched_at").notNull(),
    // R-96: the IANA zone of the place observed, as Visual Crossing names
    // it. On the observation rather than the run because observations are
    // a shared cache: a run whose hour is already cached never fetches, so
    // the zone has to be here for a cache hit to supply it. Nullable and
    // additive — manual rows have none, and nothing cached before this
    // column existed does either.
    timeZone: text("time_zone"),
  },
  (t) => [
    uniqueIndex("observations_cache_key").on(t.latR, t.lngR, t.hourBucket),
  ],
);

/**
 * A band a runner set for one run (R2b, D-24), keyed by that run.
 *
 * **Not in `weather_observations`, on purpose.** That table is a shared
 * cache keyed by place and hour: a row there answers for every runner at
 * that cell. A band is one runner's pick for one run, so putting it in the
 * cache handed it to anyone else who ran there that hour — as a hit, which
 * made their run `manual` too, dropped it from consensus and stopped it
 * ever fetching (review blocker B1). Here it belongs to its run and to
 * nothing else, and the cache holds real observations only.
 */
export const manualConditions = /*#__PURE__*/ sqliteTable("manual_conditions", {
  runId: text("run_id").primaryKey(),
  tempC: real("temp_c").notNull(),
  setAt: integer("set_at").notNull(),
  // R2b's sky pick (round 26, item 2; task 127, STR-12). NULL on a band
  // set before the sheet asked for one.
  sky: text("sky", { enum: manualSkies }),
});

/**
 * The reading for a place now, or for an hour still to come (design 306):
 * one row per cell and hour, refreshed once it is an hour old.
 *
 * **Not in `weather_observations`, on purpose** (D-156). That cache holds
 * an hour only once it has settled and is never refreshed, because a run
 * keeps its hour's weather for good. A reading for an hour still in
 * progress, or not yet begun, is a forecast the provider will revise.
 * Stored there, it would stand as that hour's weather for every run in
 * the cell. Nothing that settles a run's conditions reads this table.
 *
 * Same key as the observation cache (`cacheKeyFor`), so one provider call
 * serves every runner in the cell for that hour. Hours that have ended are
 * swept every hour (`sweepForecasts`), by the `hour_bucket` index.
 */
export const weatherForecasts = /*#__PURE__*/ sqliteTable(
  "weather_forecasts",
  {
    latR: real("lat_r").notNull(),
    lngR: real("lng_r").notNull(),
    hourBucket: integer("hour_bucket").notNull(),
    tempC: real("temp_c").notNull(),
    feelsLikeC: real("feels_like_c").notNull(),
    humidity: real("humidity").notNull(),
    windKph: real("wind_kph").notNull(),
    precipMm: real("precip_mm").notNull(),
    condition: text("condition").notNull(),
    // The place's IANA zone as the provider names it, when it named one.
    timeZone: text("time_zone"),
    fetchedAt: integer("fetched_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.latR, t.lngR, t.hourBucket] }),
    index("forecasts_hour_bucket").on(t.hourBucket),
  ],
);

/**
 * GeoNames' places of 1,000 people or more (`cities1000`, CC BY 4.0), what
 * Find matches a typed city against (#967, design 343). Reference data
 * shared by everyone, with no runner's rows, so it sits beside the
 * observation cache. `id` is GeoNames' own. Loaded by
 * `scripts/load-cities.ts`, and replaced by a reload: each load stamps its
 * rows `loaded_at`, and then deletes every row an earlier load left.
 */
export const cities = /*#__PURE__*/ sqliteTable("cities", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  // GeoNames' first-level division (a US state, a German Land): its code,
  // which for the US is the postal code, and its name. Absent where
  // GeoNames has none for the place. The keys are `normalizeIdentity`'s, what a
  // typed region or country is matched against.
  regionCode: text("region_code"),
  region: text("region"),
  regionKey: text("region_key"),
  countryCode: text("country_code").notNull(),
  // ISO 3166 alpha-3, so "USA" finds what "US" does.
  countryCode3: text("country_code3").notNull(),
  country: text("country").notNull(),
  countryKey: text("country_key").notNull(),
  lat: real("lat").notNull(),
  lng: real("lng").notNull(),
  population: integer("population").notNull(),
  // The city's IANA time zone, GeoNames' own: Find offers the cities in
  // the browser's zone before the rest (Design 410, #1654). Absent where
  // GeoNames gives none.
  timeZone: text("time_zone"),
  loadedAt: integer("loaded_at").notNull(),
});

/**
 * Each name a city is found by, as `normalizeIdentity` writes it: its GeoNames name,
 * its ASCII name, and its Latin-script alternate names, the English ones
 * among them (owner, 2026-12-06), so "Munich", "München" and "Muenchen"
 * all find one row. Loaded and replaced with `cities`.
 */
export const cityNames = /*#__PURE__*/ sqliteTable(
  "city_names",
  {
    key: text("key").notNull(),
    cityId: integer("city_id").notNull(),
    // Whether this is the city's own name or its ASCII form, rather than
    // an alternate: Find offers the cities called this before the ones
    // once called it ("Portland" before Sandusky, OH, which was).
    isMain: integer("is_main", { mode: "boolean" }).notNull(),
    loadedAt: integer("loaded_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.key, t.cityId] })],
);
