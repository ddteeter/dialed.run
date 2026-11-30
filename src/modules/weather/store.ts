/**
 * The `dialed-weather` cache: `(lat_r, lng_r, hour_bucket)` — 2dp rounding
 * (~1.1km) and hour-floor bucketing — is the whole budget story (docs/
 * tasks/103-weather.md): a cache hit never calls the provider, and two
 * points/times that round to the same key share one row.
 *
 * **The cache holds real observations only** (review blocker B1). A band a
 * runner sets by hand (R2b, D-24) is theirs, for one run, and lives in
 * `manual_conditions` keyed by that run. Before that table existed the band
 * was written here, as a `source='manual'` row in the shared cell. Nothing
 * has written one since, and no production database has ever held one —
 * the app was never deployed with that code (OPS-14) — so the reads below
 * no longer step around them.
 */
import { and, eq, inArray } from "drizzle-orm";

import { manualConditions, weatherObservations } from "../../db/schema-weather";
import { weatherDb } from "../../env";
import type { Ulid } from "../../lib/ids";
import { newUlid } from "../../lib/ids";
import type { OutboxHandler } from "../../lib/sql/outbox";
import type { ManualSky, WeatherObservation } from "../../lib/contracts";
import { chunked, IN_LIST_CHUNK, readInChunks } from "../../lib/chunked";
import { isTimeZone } from "../../lib/dates";
import { nowSeconds } from "../../lib/now";
import { roundCoordinate } from "../../lib/coords";
import { orSqlNull } from "../../lib/sql/sql-null";

export interface CacheKey {
  latR: number;
  lngR: number;
  hourBucket: number;
}

export type ObservationRow = typeof weatherObservations.$inferSelect;

export function hourBucketFor(at: Date): number {
  return Math.floor(at.getTime() / 3_600_000);
}

export function cacheKeyFor(lat: number, lng: number, at: Date): CacheKey {
  return {
    latR: roundCoordinate(lat),
    lngR: roundCoordinate(lng),
    hourBucket: hourBucketFor(at),
  };
}

/**
 * The cache-key predicate. Exported because `modules/feed` reads the same
 * table for its conditions strip and had grown its own copy of both this
 * and `cacheKeyFor` — two independent definitions of a key that has to
 * match exactly or every lookup silently returns nothing.
 */
export function matchesKey(key: CacheKey) {
  return and(
    eq(weatherObservations.latR, key.latR),
    eq(weatherObservations.lngR, key.lngR),
    eq(weatherObservations.hourBucket, key.hourBucket),
  );
}

/**
 * The observation at this cell, if one has been fetched.
 */
export async function findObservationRow(
  key: CacheKey,
): Promise<ObservationRow | undefined> {
  const rows = await weatherDb()
    .select()
    .from(weatherObservations)
    .where(matchesKey(key))
    .limit(1);
  return rows[0];
}

/**
 * Write-through after a successful provider fetch. Never clobbers an
 * existing row: a concurrent fetch for the same cell already won, and both
 * asked the same upstream about the same hour. Returns the row now at that
 * key.
 *
 * No conflict target: the cache key's UNIQUE index is the only constraint
 * a fresh row can hit (its id is new), so "any conflict" and "a conflict
 * on the key" are the same statement, and naming the columns would be a
 * second copy of the index to keep in step.
 */
async function upsertObservation(
  key: CacheKey,
  values: typeof weatherObservations.$inferInsert,
): Promise<ObservationRow> {
  await weatherDb()
    .insert(weatherObservations)
    .values(values)
    .onConflictDoNothing();
  const row = await findObservationRow(key);
  // Unreachable, and deliberately kept: the insert either wrote the row or
  // conflicted with one already there, so the read that follows always
  // finds something. The guard exists to narrow `ObservationRow |
  // undefined` for the caller, and no test can enter it — which is why the
  // mutants on this line are suppressed rather than chased.
  // Block pair, not `next-line`: prettier wraps the throw onto its own
  // lines, so the StringLiteral and CallExpression mutants sit outside
  // what a single-line directive covers.
  // Stryker disable ConditionalExpression,BooleanLiteral,CallExpression,StringLiteral
  if (!row)
    throw new Error(
      `observation upsert produced no row at ${JSON.stringify(key)}`,
    );
  // Stryker restore ConditionalExpression,BooleanLiteral,CallExpression,StringLiteral
  return row;
}

export async function upsertRealObservation(
  key: CacheKey,
  observation: WeatherObservation,
): Promise<ObservationRow> {
  const fetchedAt = nowSeconds();
  const values = {
    id: newUlid(),
    latR: key.latR,
    lngR: key.lngR,
    hourBucket: key.hourBucket,
    tempC: observation.tempC,
    feelsLikeC: observation.feelsLikeC,
    humidity: observation.humidity,
    windKph: observation.windKph,
    precipMm: observation.precipMm,
    condition: observation.condition,
    // Absent when the fetch named none. The write never overwrites a
    // row, so there is never a stale zone to clear.
    timeZone: observation.timeZone,
    source: "visualcrossing" as const,
    fetchedAt,
  };
  return upsertObservation(key, values);
}

/**
 * A run's band (R2b, D-24), on the run and nowhere else. Upserted: a
 * retried save lands the same row, and a runner who picks again before the
 * status moved (the one write that can be retried here) gets their latest
 * pick.
 */
export async function upsertManualBand(
  runId: Ulid,
  tempC: number,
  // R2b's sky (task 127, STR-12). Optional so a caller that predates the
  // pick still writes a band; a later pick replaces it either way.
  sky?: ManualSky,
): Promise<void> {
  const stampedAt = nowSeconds();
  await weatherDb()
    .insert(manualConditions)
    .values({ runId, tempC, setAt: stampedAt, sky })
    .onConflictDoUpdate({
      target: manualConditions.runId,
      set: { tempC, setAt: stampedAt, sky: orSqlNull(sky) },
    });
}

/**
 * A deleted run's band, gone (C1). Owed through the outbox by the run's
 * delete, because this database is not the one the run lived in (law 8c),
 * so it runs at least once: deleting a row already gone deletes nothing.
 * Only a run's delete calls it, and a deleted run cannot be given a band
 * again — `recordManualObservation` reads the run first.
 */
async function forgetManualBand(runId: string): Promise<void> {
  await weatherDb()
    .delete(manualConditions)
    .where(eq(manualConditions.runId, runId));
}

/**
 * The `manual_conditions_delete` handler (C1), here beside the band it
 * forgets (design 256). It ignores the core `db` the drain hands in:
 * the band is in the weather database, whose connection is this module's.
 */
export const manualConditionsHandler: OutboxHandler<"manual_conditions_delete"> =
  {
    run: (_db, payload) => forgetManualBand(payload.runId),
    context: (payload) => ({ userId: payload.userId, runId: payload.runId }),
  };

/**
 * Every band these runs carry, gone — the account purge's step (ACC-9),
 * which deletes a runner's run history a page at a time. In chunks under
 * D1's parameter cap, sent in one batch. Re-runnable for the reason `forgetManualBand` is: a band
 * already gone deletes nothing.
 */
export async function forgetManualBands(
  runIds: readonly string[],
): Promise<void> {
  const db = weatherDb();
  const [first, ...rest] = chunked(runIds, IN_LIST_CHUNK).map((chunk) =>
    db.delete(manualConditions).where(inArray(manualConditions.runId, chunk)),
  );
  if (first === undefined) return;
  await db.batch([first, ...rest]);
}

export type ManualBandRow = typeof manualConditions.$inferSelect;

/**
 * A band as a reading. Only the temperature was chosen; the rest are
 * neutral sentinels, because a band is excluded from every aggregate —
 * but `condition` is read straight onto the screen, and an empty string
 * there renders as a blank chip.
 */
export function bandObservation(band: ManualBandRow): WeatherObservation {
  return {
    tempC: band.tempC,
    feelsLikeC: band.tempC,
    humidity: 0,
    windKph: 0,
    precipMm: 0,
    condition: "manual",
  };
}

/**
 * A cached reading's columns, whichever cache it came from: the observation
 * cache and the forecast cache (`./forecast`) store the same reading.
 */
export function toWeatherObservation(
  row: Pick<
    ObservationRow,
    | "tempC"
    | "feelsLikeC"
    | "humidity"
    | "windKph"
    | "precipMm"
    | "condition"
    | "timeZone"
  >,
): WeatherObservation {
  return {
    tempC: row.tempC,
    feelsLikeC: row.feelsLikeC,
    humidity: row.humidity,
    windKph: row.windKph,
    precipMm: row.precipMm,
    condition: row.condition,
    // Re-checked on the way out: the column is text, and a row can hold a
    // zone that was valid when written and is not in this runtime's ICU.
    ...(isTimeZone(row.timeZone) && { timeZone: row.timeZone }),
  };
}

/**
 * Every distinct hour-bucket cache key a run touches, starting with its
 * start hour.
 *
 * **The write and the read share this walk, and must.** `attach.ts` calls it
 * to decide which hours to resolve, and `feed/conditions/conditions.ts` calls it to
 * decide which to read back. A second copy of the rounding or the cap would
 * let the two disagree silently: the reader would look for an hour the
 * writer never fetched, or stop before an hour it did. Capped: a plausible long run is a handful of hours, and the
 * cap stops a bad duration turning one attach into hundreds of upstream
 * calls.
 */
const MAX_SAMPLED_HOURS = 6;

function sampledHourCount(startedAt: number, durationS: number): number {
  const spanned =
    Math.floor((startedAt + Math.max(durationS, 0)) / 3600) -
    Math.floor(startedAt / 3600);
  return Math.min(spanned + 1, MAX_SAMPLED_HOURS);
}

export function runHourKeys(
  lat: number,
  lng: number,
  startedAt: number,
  durationS: number,
): CacheKey[] {
  return Array.from(
    { length: sampledHourCount(startedAt, durationS) },
    (_unused, index) =>
      cacheKeyFor(lat, lng, new Date((startedAt + index * 3600) * 1000)),
  );
}

/**
 * The hour bucket of the last hour `runHourKeys` walks for a run — the
 * same walk and the same cap, without needing the run's place. The retry
 * cron reads it to know when a run's last hour settles (D-156), and a
 * run with no coordinates still has one.
 */
export function lastSampledHourBucket(
  startedAt: number,
  durationS: number,
): number {
  return (
    hourBucketFor(new Date(startedAt * 1000)) +
    sampledHourCount(startedAt, durationS) -
    1
  );
}

/**
 * Every band set for these runs, by run id. A primary-key read, in chunks
 * under D1's parameter cap.
 */
export async function manualBandsFor(
  runIds: readonly string[],
): Promise<ManualBandRow[]> {
  return readInChunks(runIds, (chunk) =>
    weatherDb()
      .select()
      .from(manualConditions)
      .where(inArray(manualConditions.runId, chunk)),
  );
}

export async function findManualBand(
  runId: Ulid,
): Promise<ManualBandRow | undefined> {
  const [band] = await manualBandsFor([runId]);
  return band;
}
