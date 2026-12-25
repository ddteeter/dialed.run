import { and, eq, gte, lte } from "drizzle-orm";

import {
  outfitEntries,
  outfitEntryItems,
  runConditions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import {
  weatherForecasts,
  weatherObservations,
} from "../../src/db/schema-weather";
import {
  CALL_VERDICT_THRESHOLD,
  isStrangerAudience,
  pointSpan,
  weatherHalfOf,
} from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import {
  type Seeded,
  seedEntry,
  seedRunner,
} from "../conformance/feed-support";
import { withLocalDb } from "../support/local-db";

/**
 * The Call journey's rows (design 361): a runner over the verdict
 * threshold at home in Minneapolis, the forecast for every hour the
 * journey can ask about, and five other runners who shared a run in that
 * forecast's conditions. Every id goes into one `Seeded`, so
 * `removeSeeded` takes back exactly these rows.
 *
 * Each run's copy of its conditions (`run_conditions`, D-175) is built by
 * the writer's own `weatherHalfOf` from the reading seeded at its start,
 * as settling the run would have written it, and carries the entry's half
 * as saving the verdict would (`seedRunCopy` in `feed-support` does the
 * same for one run).
 */

/**
Home, rounded to the weather caches' two places. No other spec seeds it.
*/
const HOME = { lat: 44.98, lng: -93.27 };

/**
 * The feels-like of every run and every forecast hour here, 73 °F: no
 * other spec seeds a reading within the consensus band of it, so the
 * runners block counts these five runners alone.
 */
const CALL_FEELS_C = 23;

/**
How many runners in the hour's conditions, and how many of them dialed.
*/
export const OTHER_RUNNERS = 5;
export const OTHERS_DIALED = 4;

const HOUR_S = 3600;
const DAY_S = 86_400;
const QUARTER_S = 900;

/**
 * The hours a forecast is seeded for, around now: enough for "now", the
 * usual start's next hour, and any quarter hour today or tomorrow on the
 * runner's clock.
 */
const FORECAST_HOURS_BEFORE = 30;
const FORECAST_HOURS_AFTER = 54;

/**
 * Two kits of four, one piece in each group the Call can leave a piece out
 * of: the usual kit, dialed on most runs, and the other, a bit warm on
 * the rest, with its tee flagged as too much. Each group then has a
 * runner-up, so the Call has four why-nots: three, and one more behind
 * "1 more".
 */
export const USUAL_KIT = [
  { name: "Race singlet", category: "top", type: "singlet" },
  { name: "Split shorts", category: "bottom", type: "shorts" },
  { name: "Road flats", category: "shoes", type: "shoes" },
  { name: "Thin socks", category: "socks", type: "socks" },
] as const;

export const OTHER_KIT = [
  { name: "Cotton tee", category: "top", type: "tee" },
  { name: "Half tights", category: "bottom", type: "halfTights" },
  { name: "Trail shoes", category: "shoes", type: "shoes" },
  { name: "Wool socks", category: "socks", type: "socks" },
] as const;

/**
Runs in the other kit; every other counted run is in the usual one.
*/
export const OTHER_KIT_RUNS = 4;

/**
Every counted run: one over the threshold.
*/
export const COUNTED_RUNS = CALL_VERDICT_THRESHOLD + 1;

/**
The reading every seeded run and forecast hour holds.
*/
const READING = {
  tempC: CALL_FEELS_C + 1,
  feelsLikeC: CALL_FEELS_C,
  humidity: 60,
  windKph: 10,
  precipMm: 0,
  condition: "clear",
} as const;

/**
The copy's weather half for one run, by the writer's own function.
*/
const WEATHER_HALF = weatherHalfOf({
  ...READING,
  source: "visualcrossing",
  span: pointSpan(READING.tempC, READING.feelsLikeC),
});

/**
The runner's home, zone and units, as saving them in settings leaves them.
*/
export async function placeRunner(userId: string): Promise<void> {
  await withLocalDb(({ core }) =>
    core
      .update(userProfiles)
      .set({
        cityLabel: "Minneapolis, MN, United States",
        lat: HOME.lat,
        lng: HOME.lng,
        timeZone: "America/Chicago",
        tempUnit: "f",
        distanceUnit: "mi",
      })
      .where(eq(userProfiles.userId, userId)),
  );
}

type Piece = (typeof USUAL_KIT | typeof OTHER_KIT)[number];

function garmentRow(rows: Seeded, userId: string, piece: Piece, at: number) {
  const id = newUlid();
  rows.items.push(id);
  return { id, userId, ...piece, origin: "manual" as const, createdAt: at };
}

/**
 * The runner's counted runs, newest first, a day apart, each three hours
 * later in the day than now, so the usual start is a quarter hour still
 * to come today (or, late in the evening, tomorrow).
 */
export function runStarts(now: number, count = COUNTED_RUNS): number[] {
  const later = now - (now % QUARTER_S) + 3 * HOUR_S;
  return Array.from(
    { length: count },
    (_, index) => later - (index + 1) * DAY_S,
  );
}

/**
 * The runner's closet and their counted runs: a kit, a verdict, and the
 * conditions settled at home, with the reading each copy was made from.
 */
export async function seedCountedRuns(
  rows: Seeded,
  userId: string,
  now: number,
): Promise<void> {
  const usual = USUAL_KIT.map((piece) => garmentRow(rows, userId, piece, now));
  const other = OTHER_KIT.map((piece) => garmentRow(rows, userId, piece, now));
  const starts = runStarts(now);
  const oldest = starts.at(-1) ?? now;
  await withLocalDb(async ({ core, weather }) => {
    // A run of this spec killed mid-way leaves its readings behind, and
    // the cache key is unique: take the cells back before claiming them.
    await weather
      .delete(weatherObservations)
      .where(atHome(weatherObservations, oldest, starts[0] ?? now));
    await core.insert(wardrobeItems).values([...usual, ...other]);
    for (const [index, startedAt] of starts.entries()) {
      const isOther = index < OTHER_KIT_RUNS;
      await seedRun(core, weather, rows, {
        userId,
        startedAt,
        kit: isOther ? other : usual,
        verdict: isOther ? 1 : 0,
      });
    }
  });
}

type Databases = Parameters<Parameters<typeof withLocalDb>[0]>[0];

async function seedRun(
  core: Databases["core"],
  weather: Databases["weather"],
  rows: Seeded,
  run: Readonly<{
    userId: string;
    startedAt: number;
    kit: readonly { id: string; type: string }[];
    verdict: number;
  }>,
): Promise<void> {
  const runId = newUlid();
  const entryId = newUlid();
  const observationId = newUlid();
  rows.runs.push(runId);
  rows.entries.push(entryId);
  rows.observations.push(observationId);
  await core.batch([
    core.insert(runs).values({
      id: runId,
      userId: run.userId,
      title: "Lake loop",
      source: "manual",
      startedAt: run.startedAt,
      durationS: 2700,
      distanceM: 8047,
      lat: HOME.lat,
      lng: HOME.lng,
      indoor: false,
      weatherStatus: "attached",
    }),
    core.insert(outfitEntries).values({
      id: entryId,
      userId: run.userId,
      runId,
      verdict: run.verdict,
      audience: "private",
      createdAt: run.startedAt,
    }),
    core.insert(outfitEntryItems).values(
      run.kit.map((piece) => ({
        entryId,
        itemId: piece.id,
        // The tee was too much on every warm run.
        flag: piece.type === "tee" ? ("too_much" as const) : undefined,
      })),
    ),
    core.insert(runConditions).values({
      runId,
      userId: run.userId,
      ...WEATHER_HALF,
      verdict: run.verdict,
      entryCreatedAt: run.startedAt,
      entryShared: isStrangerAudience("private"),
    }),
  ]);
  await weather.insert(weatherObservations).values({
    id: observationId,
    latR: HOME.lat,
    lngR: HOME.lng,
    hourBucket: Math.floor(run.startedAt / HOUR_S),
    ...READING,
    source: "visualcrossing",
    fetchedAt: run.startedAt + HOUR_S,
  });
}

/**
A weather cache's rows at home between two instants' hours.
*/
function atHome(
  cache: typeof weatherForecasts | typeof weatherObservations,
  from: number,
  to: number,
) {
  return and(
    eq(cache.latR, HOME.lat),
    eq(cache.lngR, HOME.lng),
    gte(cache.hourBucket, Math.floor(from / HOUR_S)),
    lte(cache.hourBucket, Math.floor(to / HOUR_S)),
  );
}

/**
 * The forecast at home for every hour the journey can ask about, fetched
 * a moment ago, so the Call serves it rather than asking the provider
 * (e2e has no Visual Crossing key). Each cell is remembered for
 * `removeSeeded`.
 */
export async function seedHomeForecasts(
  rows: Seeded,
  now: number,
): Promise<void> {
  const first = Math.floor(now / HOUR_S) - FORECAST_HOURS_BEFORE;
  const cells = Array.from(
    { length: FORECAST_HOURS_BEFORE + FORECAST_HOURS_AFTER + 1 },
    (_, index) => ({
      latR: HOME.lat,
      lngR: HOME.lng,
      hourBucket: first + index,
    }),
  );
  rows.nowReadings.push(...cells);
  await withLocalDb(async ({ weather }) => {
    await weather
      .delete(weatherForecasts)
      .where(
        atHome(
          weatherForecasts,
          first * HOUR_S,
          (first + cells.length) * HOUR_S,
        ),
      );
    for (const cell of cells) {
      await weather.insert(weatherForecasts).values({
        ...cell,
        ...READING,
        timeZone: "America/Chicago",
        fetchedAt: now,
      });
    }
  });
}

/**
 * Five runners elsewhere who shared a run in the forecast's conditions in
 * the last three days, four of them dialed: RUNNERS IN THESE CONDITIONS'
 * "4 of 5 dialed".
 */
export async function seedOthersInTheHour(
  rows: Seeded,
  suffix: string,
  now: number,
): Promise<void> {
  for (let index = 0; index < OTHER_RUNNERS; index += 1) {
    const userId = await seedRunner(
      rows,
      `call_${suffix}_${String(index)}`,
      "America/Chicago",
    );
    await seedEntry(rows, {
      userId,
      place: { lat: (3101 + index) / 100, lng: 72.31 },
      startedAt: now - (2 + index) * HOUR_S,
      feelsLikeC: CALL_FEELS_C,
      verdict: index < OTHERS_DIALED ? 0 : -1,
    });
  }
}
