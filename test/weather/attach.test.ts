import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { rateLimits, runs } from "../../src/db/schema-core";
import {
  manualConditions,
  weatherForecasts,
  weatherObservations,
} from "../../src/db/schema-weather";
import { env } from "../../src/env";
import { newUlid, type Ulid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  spendNothing,
  WEATHER_CALLS_PER_DAY,
} from "../../src/modules/weather/budget";
import { countRow } from "../rate-limit-rows";
import { runInD1Scope, scopedDb } from "../../src/lib/sql/d1-session";
import {
  attachObservation,
  recordManualObservation,
  retryPendingWeather,
} from "../../src/modules/weather";
import { timeZoneAt } from "../../src/modules/weather/zone";
import {
  cacheKeyFor,
  upsertManualBand,
  upsertRealObservation,
} from "../../src/modules/weather/store";
import {
  askedEpochs,
  mockVisualCrossing,
  pinNow,
  requestUrl,
} from "./fixtures/visual-crossing-observation";
import { spiedBinding } from "../d1-spy";
import { observationsForRuns } from "../../src/modules/feed/conditions/conditions";

const OBSERVATION_HOUR_EPOCH = 1_768_485_600; // 07:00 fixture hour

function coreDb() {
  return drizzle(env.DIALED_CORE);
}

/**
 * `lat`/`lng` default to a real location; pass `{ noLocation: true }` to
 * omit both entirely (leaving the nullable columns unset — NULL — rather
 * than assigning `null` explicitly).
 */
async function insertRun(
  overrides: Partial<typeof runs.$inferInsert> & {
    noLocation?: boolean;
    /**
    Leave exactly one coordinate column unset, to make a half-located run.
    */
    omit?: "lat" | "lng";
  } = {},
): Promise<Ulid> {
  const { noLocation, omit, ...rest } = overrides;
  const id = newUlid();
  await coreDb()
    .insert(runs)
    .values({
      id,
      userId: newUlid(),
      source: "manual",
      startedAt: OBSERVATION_HOUR_EPOCH,
      durationS: 1800,
      distanceM: 5000,
      ...(!noLocation && {
        ...(omit !== "lat" && { lat: 44.98 }),
        ...(omit !== "lng" && { lng: -93.27 }),
      }),
      indoor: false,
      title: "Test run",
      ...rest,
    });
  return id;
}

async function statusOf(runId: Ulid): Promise<string | undefined> {
  const [row] = await coreDb()
    .select()
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  return row?.weatherStatus;
}

/**
 * A fresh Response per call. `mockResolvedValue` hands back the same object
 * every time, and a Response body can only be read once — which stayed
 * invisible while every test called fetch exactly once, and then showed up
 * as a parse failure the moment one sampled multiple hours.
 */
/**
 * Swallows a `console.warn` and hands back the spy. Every degraded path
 * logs, and a test that lets those through buries the real output.
 */
function silenceWarn() {
  return vi.spyOn(console, "warn").mockImplementation(nothing);
}

function nothing(): void {
  /*
   * The point is to do nothing.
   */
}

function mockFetchJson(body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json(body)));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("attachObservation (103)", () => {
  it("no-ops on an indoor run and leaves status unchanged", async () => {
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ indoor: true, noLocation: true });
    await attachObservation(runId);
    expect(await statusOf(runId)).toBe("none");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("no-ops on a run with no location", async () => {
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ noLocation: true });
    await attachObservation(runId);
    expect(await statusOf(runId)).toBe("none");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a cache hit attaches without ever calling the provider", async () => {
    const runId = await insertRun({ lat: 50.5, lng: 12.5 });
    const key = cacheKeyFor(
      50.5,
      12.5,
      new Date(OBSERVATION_HOUR_EPOCH * 1000),
    );
    await upsertRealObservation(key, {
      tempC: 1,
      feelsLikeC: -1,
      humidity: 90,
      windKph: 5,
      precipMm: 0,
      condition: "fog",
    });
    const fetchSpy = mockVisualCrossing();
    expect(await attachObservation(runId)).toBe("attached");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("attached");
  });

  it("never attaches a reading for now as a run's observation (D-156)", async () => {
    // The forecast cache holds the hour's reading while it was still in
    // progress (design 306): a run's weather is only ever the settled hour.
    const runId = await insertRun({ lat: 50.75, lng: 12.75 });
    const key = cacheKeyFor(
      50.75,
      12.75,
      new Date(OBSERVATION_HOUR_EPOCH * 1000),
    );
    await drizzle(env.DIALED_WEATHER)
      .insert(weatherForecasts)
      .values({
        ...key,
        tempC: 30,
        feelsLikeC: 30,
        humidity: 1,
        windKph: 1,
        precipMm: 0,
        condition: "Forecast",
        fetchedAt: nowSeconds(),
      });
    const fetchSpy = mockVisualCrossing();

    expect(await attachObservation(runId)).toBe("attached");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const observations = await observationsForRuns([
      {
        id: runId,
        lat: 50.75,
        lng: 12.75,
        startedAt: OBSERVATION_HOUR_EPOCH,
        durationS: 1800,
      },
    ]);
    expect(observations.get(runId)?.condition).toBe("Overcast");
  });

  it("a cache miss fetches, writes through, and attaches", async () => {
    const runId = await insertRun({ lat: 51.5, lng: 13.5 });
    mockVisualCrossing();
    await attachObservation(runId);
    expect(await statusOf(runId)).toBe("attached");
  });

  it("a provider failure degrades to pending, never throwing", async () => {
    const runId = await insertRun({ lat: 52.5, lng: 14.5 });
    mockFetchJson({ unexpected: "shape" });
    await expect(attachObservation(runId)).resolves.toBe("pending");
    expect(await statusOf(runId)).toBe("pending");
  });

  it("is idempotent: re-invoking an attached run never calls the provider again", async () => {
    const runId = await insertRun({ lat: 53.5, lng: 15.5 });
    const fetchSpy = mockVisualCrossing();
    await attachObservation(runId);
    expect(await statusOf(runId)).toBe("attached");
    fetchSpy.mockClear();

    await attachObservation(runId);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("attached");
  });
});

describe("attachObservation samples every hour a run spans", () => {
  /**
   * A long run resolved only at its start hour is remembered as the
   * conditions it began in. The verdict covers the whole run, so that
   * mislabels the training signal the call epic depends on — a 9-11am run
   * that warmed up 8 degrees would teach the model that the *starting*
   * temperature meant overdressed.
   */
  it("resolves one observation per hour bucket for a multi-hour run", async () => {
    const fetchSpy = mockVisualCrossing();
    // Its own coordinates: observations are a shared cache keyed by
    // rounded lat/lng/hour, and these tests share a database, so a
    // location another test already resolved would be a cache hit here.
    const lat = 40.11;
    const lng = -70.11;
    // Starts on the hour and runs for two hours: hours 0, 1 and 2.
    const runId = await insertRun({ durationS: 2 * 3600, lat, lng });

    await attachObservation(runId);

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(await statusOf(runId)).toBe("attached");

    const stored = await drizzle(env.DIALED_WEATHER)
      .select()
      .from(weatherObservations)
      .where(eq(weatherObservations.latR, lat));
    const buckets = stored.map((row) => row.hourBucket);
    const startBucket = Math.floor(OBSERVATION_HOUR_EPOCH / 3600);
    expect(new Set(buckets)).toEqual(
      new Set([startBucket, startBucket + 1, startBucket + 2]),
    );
  });

  it("costs six records for six hour-keys, not six days (OPS-6)", async () => {
    // Audit finding 0.6: each hour used to ask for its whole day with
    // `include=hours` — 24 records to keep one, so a cold six-hour run
    // cost 144. Now each hour-key is one single-datetime request with
    // `include=current`, one record each (Visual Crossing's docs: "the
    // query cost will be one"). Storing the whole day instead would cost
    // 24 for this run — more, unless four other runs share the cell.
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({
      durationS: 5 * 3600 + 1800,
      lat: 40.66,
      lng: -70.66,
    });

    await attachObservation(runId);

    const urls = fetchSpy.mock.calls.map(([input]) => requestUrl(input));
    expect(urls).toHaveLength(6);
    expect(urls.map((url) => url.searchParams.get("include"))).toStrictEqual(
      Array.from({ length: 6 }, () => "current"),
    );
    const asked = urls.map((url) => url.pathname.split("/").at(-1));
    expect(asked.map(Number)).toStrictEqual(
      Array.from(
        { length: 6 },
        (_unused, hour) => OBSERVATION_HOUR_EPOCH + hour * 3600,
      ),
    );
  });

  it("still resolves exactly one observation for a short run", async () => {
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ durationS: 1500, lat: 41.22, lng: -71.22 });

    await attachObservation(runId);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("does not re-fetch a later hour another run already cached", async () => {
    const startBucket = Math.floor(OBSERVATION_HOUR_EPOCH / 3600);
    await upsertRealObservation(
      { latR: 42.33, lngR: -72.33, hourBucket: startBucket + 1 },
      {
        tempC: 5,
        feelsLikeC: 3,
        humidity: 70,
        windKph: 10,
        precipMm: 0,
        condition: "clear",
      },
    );
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ durationS: 3600, lat: 42.33, lng: -72.33 });

    await attachObservation(runId);

    // Hour 0 is fetched; hour 1 was already in the shared cache.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("recordManualObservation (103, D-24)", () => {
  it("writes the band against the run, links it, and never overwrites a resolved run", async () => {
    const runId = await insertRun({ lat: 54.5, lng: 16.5 });
    await recordManualObservation(runId, -3);
    expect(await statusOf(runId)).toBe("manual");

    // Idempotent against an already-resolved run: a second call is a
    // no-op, and asserting the *temperature* is what proves it. The status
    // is "manual" either way, so a second write would land unnoticed.
    await recordManualObservation(runId, 40);
    expect(await statusOf(runId)).toBe("manual");
    expect(await bandOf(runId)).toBeCloseTo(-3, 5);
  });

  it("never writes the band into the shared cache cell (B1)", async () => {
    const runId = await insertRun({ lat: 54.6, lng: 16.6 });
    await recordManualObservation(runId, -3);
    const stored = await observationsAt(54.6);
    expect(stored.size).toBe(0);
  });

  // Round 62 · 354: R2b without coordinates. The band is the run's own.
  it("stores the band for a run with no place, and settles it", async () => {
    const runId = await insertRun({ noLocation: true });
    await recordManualObservation(runId, 10);
    expect(await statusOf(runId)).toBe("manual");
    expect(await bandOf(runId)).toBeCloseTo(10, 5);
  });
});

/**
 * The degraded paths, asserted rather than assumed.
 *
 * `attachObservation` returns its outcome and never throws (law 5), which
 * makes "what happened" a value a caller — and a test — can read. Every
 * one of these was a surviving mutant: the outcome strings could all be
 * emptied, the not-found branch was never entered at all, and the warn
 * calls that are the only operational trace of a degradation could be
 * silenced without a test noticing.
 */
describe("attachObservation reports what it did", () => {
  it("skips a run that does not exist, and says so in the log", async () => {
    const warn = silenceWarn();
    const missing = newUlid();

    await expect(attachObservation(missing)).resolves.toBe("skipped-not-found");

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("attach: run not found"),
      { runId: missing },
    );
  });

  it("skips an already-resolved run without touching it", async () => {
    const runId = await insertRun({ lat: 55.5, lng: 17.5 });
    mockVisualCrossing();
    expect(await attachObservation(runId)).toBe("attached");

    expect(await attachObservation(runId)).toBe("skipped-resolved");
  });

  it("skips an indoor run, logging which run and that it was indoor", async () => {
    const warn = silenceWarn();
    const runId = await insertRun({ indoor: true, noLocation: true });

    await expect(attachObservation(runId)).resolves.toBe("skipped-no-location");

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("attach: no-op"),
      { runId, indoor: true },
    );
  });

  it("skips an outdoor run with no coordinates", async () => {
    silenceWarn();
    const runId = await insertRun({ noLocation: true });
    await expect(attachObservation(runId)).resolves.toBe("skipped-no-location");
  });

  it("degrades to pending and logs why when the provider fails", async () => {
    const warn = silenceWarn();
    const runId = await insertRun({ lat: 56.5, lng: 18.5 });
    mockFetchJson({ unexpected: "shape" });

    await expect(attachObservation(runId)).resolves.toBe("pending");

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("provider call failed"),
      // The run id is what makes the line actionable; an empty context
      // object is the mutant that hides it.
      expect.objectContaining({ runId }),
    );
  });

  it("reports `manual` for a run whose own band is already set", async () => {
    // The band landed and the status write after it did not: the run is
    // re-driven, and settles on its band rather than fetching over it.
    const runId = await insertRun({ lat: 57.5, lng: 19.5 });
    await upsertManualBand(runId, -7);
    const fetchSpy = mockVisualCrossing();

    expect(await attachObservation(runId)).toBe("manual");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("manual");
  });
});

/**
 * Review blocker B1. A band is one runner's pick for one run; the cache
 * cell answers for everyone who ran at that place and hour. When the band
 * lived in the cell, the next runner there got it as a cache hit: their
 * run went `manual` on someone else's guess, dropped out of consensus, and
 * never fetched the real weather.
 */
describe("a band set for one run is never another run's weather (B1)", () => {
  const lat = 57.61;
  const lng = 19.61;

  it("a second runner in the same place and hour fetches a real observation", async () => {
    const first = await insertRun({ lat, lng, weatherStatus: "failed" });
    await recordManualObservation(first, -7);
    const second = await insertRun({ lat, lng });
    const fetchSpy = mockVisualCrossing();

    expect(await attachObservation(second)).toBe("attached");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await statusOf(second)).toBe("attached");
    const stored = await observationsAt(lat);
    const cell = stored.get(Math.floor(OBSERVATION_HOUR_EPOCH / 3600));
    expect(cell?.tempC).toBeCloseTo(-4.8, 5);
    // And the first runner's band is still theirs, untouched.
    expect(await statusOf(first)).toBe("manual");
    expect(await bandOf(first)).toBe(-7);
  });
});

/**
The band stored against this run, if any.
*/
async function bandOf(runId: Ulid): Promise<number | undefined> {
  const [row] = await drizzle(env.DIALED_WEATHER)
    .select()
    .from(manualConditions)
    .where(eq(manualConditions.runId, runId));
  return row?.tempC;
}

/**
Every observation row stored for this rounded latitude, by hour bucket.
*/
async function observationsAt(
  lat: number,
): Promise<Map<number, { tempC: number }>> {
  const rows = await drizzle(env.DIALED_WEATHER)
    .select()
    .from(weatherObservations)
    .where(eq(weatherObservations.latR, lat));
  return new Map(rows.map((row) => [row.hourBucket, { tempC: row.tempC }]));
}

describe("each sampled hour gets that hour's weather", () => {
  /**
   * Not the same assertion as "three buckets were written". The bucket
   * comes from the run's own clock; the *temperature* comes from the date
   * handed to the provider, and those are two different computations. With
   * only the bucket asserted, every arithmetic mutant in the date — a
   * multiply flipped to a divide, a plus to a minus — wrote three rows
   * with the right keys and the wrong weather, silently.
   *
   * The fixture's hours are 06:00 (-5.6), 07:00 (-4.8) and 08:00 (-3.9),
   * and the provider picks the nearest, so a shifted date shows up as the
   * wrong temperature rather than a missing row.
   */
  it("stores hour 0's temperature in hour 0 and hour 1's in hour 1", async () => {
    mockVisualCrossing();
    const lat = 43.44;
    const lng = -73.44;
    const runId = await insertRun({ durationS: 3600, lat, lng });

    await attachObservation(runId);

    const startBucket = Math.floor(OBSERVATION_HOUR_EPOCH / 3600);
    const stored = await observationsAt(lat);
    expect(stored.get(startBucket)?.tempC).toBeCloseTo(-4.8, 5);
    expect(stored.get(startBucket + 1)?.tempC).toBeCloseTo(-3.9, 5);
  });

  it("names the run in no hour it stores (C1)", async () => {
    // The row is a shared cache cell, found by place and hour. One that
    // named a run outlived that run's deletion, so none does — read raw,
    // as the migrated database holds it, not through the drizzle shape.
    mockVisualCrossing();
    const lat = 43.55;
    const lng = -73.55;
    const runId = await insertRun({ durationS: 3600, lat, lng });

    await attachObservation(runId);

    const { results } = await env.DIALED_WEATHER.prepare(
      "SELECT * FROM weather_observations WHERE lat_r = ?",
    )
      .bind(lat)
      .all();
    expect(results).toHaveLength(2);
    for (const row of results) {
      expect(Object.keys(row)).not.toContain("run_id");
      expect(Object.values(row)).not.toContain(runId);
    }
  });
});

describe("a half-located run is not located", () => {
  // `lat || lng` being null is one condition with two ways to be true, and
  // every fixture set both or neither — so the mutant that turns the `||`
  // into an `&&` (needing *both* to be missing) survived. A run with a
  // latitude and no longitude cannot be keyed.
  it("skips a run with a latitude but no longitude", async () => {
    silenceWarn();
    const runId = await insertRun({ omit: "lng" });
    await expect(attachObservation(runId)).resolves.toBe("skipped-no-location");
  });

  it("skips a run with a longitude but no latitude", async () => {
    silenceWarn();
    const runId = await insertRun({ omit: "lat" });
    await expect(attachObservation(runId)).resolves.toBe("skipped-no-location");
  });

  it("skips an outdoor run that is fully located only because it is indoors", async () => {
    // The `indoor` arm on its own, with both coordinates present.
    silenceWarn();
    const runId = await insertRun({ indoor: true, lat: 46.1, lng: -76.1 });
    await expect(attachObservation(runId)).resolves.toBe("skipped-no-location");
  });
});

describe("recordManualObservation refuses what it cannot key", () => {
  it("names the run it could not find", async () => {
    const missing = newUlid();
    // Unlike attach, this one throws: it is a user typing a temperature
    // into a form, so a silent no-op would look like a successful save.
    await expect(recordManualObservation(missing, 5)).rejects.toThrow(missing);
  });

  it("links to a real observation rather than overwriting it with a guess", async () => {
    // The manual write never wins against a resolved row, so the run ends
    // up `attached` — reading the row back is what tells us which it got,
    // and the status has to follow the row rather than the intent.
    const lat = 47.25;
    const lng = -77.25;
    const runId = await insertRun({ lat, lng });
    await upsertRealObservation(
      cacheKeyFor(lat, lng, new Date(OBSERVATION_HOUR_EPOCH * 1000)),
      {
        tempC: 2,
        feelsLikeC: 0,
        humidity: 60,
        windKph: 8,
        precipMm: 0,
        condition: "clear",
      },
    );

    await recordManualObservation(runId, -20);

    expect(await statusOf(runId)).toBe("attached");
    expect(await bandOf(runId)).toBeUndefined();
    const stored = await observationsAt(lat);
    expect(
      stored.get(Math.floor(OBSERVATION_HOUR_EPOCH / 3600))?.tempC,
    ).toBeCloseTo(2, 5);
  });

  it("leaves an already-attached run alone", async () => {
    const runId = await insertRun({ lat: 48.35, lng: -78.35 });
    mockVisualCrossing();
    await attachObservation(runId);
    expect(await statusOf(runId)).toBe("attached");

    await recordManualObservation(runId, 30);

    expect(await statusOf(runId)).toBe("attached");
    const stored = await observationsAt(48.35);
    expect(
      stored.get(Math.floor(OBSERVATION_HOUR_EPOCH / 3600))?.tempC,
    ).toBeCloseTo(-4.8, 5);
  });
});

describe("a run whose conditions are already settled is left alone", () => {
  it("skips a run resolved from a human-typed temperature", async () => {
    // "Resolved" is two statuses, and only `attached` was ever tested —
    // so the `manual` half of the check could be deleted without a
    // failure, and the retry cron would have re-fetched every run whose
    // temperature someone had typed.
    const runId = await insertRun({ lat: 49.45, lng: -79.45 });
    await recordManualObservation(runId, -12);
    expect(await statusOf(runId)).toBe("manual");
    const fetchSpy = mockVisualCrossing();

    expect(await attachObservation(runId)).toBe("skipped-resolved");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("does not re-key a run marked attached whose cache cell is empty", async () => {
    // The state an older row can be in: the status says settled, the cell
    // it pointed at is gone. Writing a manual guess into it now would
    // rewrite history for every run sharing that cell.
    const runId = await insertRun({
      lat: 49.55,
      lng: -79.55,
      weatherStatus: "attached",
    });

    await recordManualObservation(runId, 25);

    expect(await statusOf(runId)).toBe("attached");
    const stored = await observationsAt(49.55);
    expect(stored.size).toBe(0);
    expect(await bandOf(runId)).toBeUndefined();
  });

  it("counts a run that resolves to a typed temperature as attached", async () => {
    // The retry cron's tally: `manual` counts as resolved, because the
    // run leaves the pending queue either way.
    const lat = 49.65;
    const lng = -79.65;
    const runId = await insertRun({ lat, lng, weatherStatus: "pending" });
    await upsertManualBand(runId, -14);
    mockVisualCrossing();

    const result = await retryPendingWeather(nothing);

    expect(await statusOf(runId)).toBe("manual");
    expect(result.attached).toBeGreaterThanOrEqual(1);
  });
});

/**
Someone else's weather, at the cell a dropped coordinate check would key to.
*/
async function plantAt(lat: number, lng: number): Promise<void> {
  await upsertRealObservation(
    cacheKeyFor(lat, lng, new Date(OBSERVATION_HOUR_EPOCH * 1000)),
    {
      tempC: 33,
      feelsLikeC: 35,
      humidity: 90,
      windKph: 2,
      precipMm: 0,
      condition: "somewhere else",
    },
  );
}

describe("half a location is no location, in every direction", () => {
  /**
   * `cacheKeyFor` rounds, and rounding `null` gives 0 — so dropping half
   * of a "no coordinates" check does not crash, it keys the run to a
   * different place on Earth. Planting an observation at each half-key is
   * what makes that visible: with the check intact these runs resolve to
   * nothing, and with half of it gone they resolve to someone else's
   * weather.
   */
  it("keeps a band, not a reading at latitude 0, for a run missing its latitude", async () => {
    await plantAt(0, 31.75);
    const runId = await insertRun({ omit: "lat", lng: 31.75 });
    await recordManualObservation(runId, 5);
    expect(await statusOf(runId)).toBe("manual");
    expect(await bandOf(runId)).toBeCloseTo(5, 5);
  });

  it("keeps a band, not a reading at longitude 0, for a run missing its longitude", async () => {
    await plantAt(31.85, 0);
    const runId = await insertRun({ omit: "lng", lat: 31.85 });
    await recordManualObservation(runId, 5);
    expect(await statusOf(runId)).toBe("manual");
    expect(await bandOf(runId)).toBeCloseTo(5, 5);
  });
});

async function constraintsAround(work: () => Promise<unknown>) {
  const spy = spiedBinding(env.DIALED_WEATHER);
  await runInD1Scope(undefined, async () => {
    await scopedDb(spy.binding, "weather").all(sql`select 1`);
    await work();
  });
  return spy.opened;
}

describe("weather cache reads that decide a write read the primary (design 143)", () => {
  it("pins weather for an attach", async () => {
    expect(await constraintsAround(() => attachObservation(newUlid()))).toEqual(
      ["first-unconstrained", "first-primary"],
    );
  });

  it("pins weather for a manual band", async () => {
    expect(
      await constraintsAround(() =>
        expect(recordManualObservation(newUlid(), 4)).rejects.toThrow(
          "not found",
        ),
      ),
    ).toEqual(["first-unconstrained", "first-primary"]);
  });
});

/**
 * D-156: an hour is fetched only once it has settled — two hours after it
 * ends — because the cache cell it lands in is shared and never refreshed.
 *
 * The run starts at 07:00 and runs two hours, so it spans 07, 08 and 09.
 * Those settle at 10:00, 11:00 and 12:00: three, four and five hours after
 * it started. The clock is pinned, so each boundary is exact.
 */
async function cachedBuckets(lat: number): Promise<number[]> {
  const rows = await drizzle(env.DIALED_WEATHER)
    .select()
    .from(weatherObservations)
    .where(eq(weatherObservations.latR, lat));
  return rows.map((row) => row.hourBucket).toSorted((a, b) => a - b);
}

describe("only settled hours are fetched (D-156)", () => {
  const SETTLES = {
    first: OBSERVATION_HOUR_EPOCH + 3 * 3600,
    second: OBSERVATION_HOUR_EPOCH + 4 * 3600,
    last: OBSERVATION_HOUR_EPOCH + 5 * 3600,
  };
  const START_BUCKET = Math.floor(OBSERVATION_HOUR_EPOCH / 3600);

  it("asks for nothing while every hour is too recent, and marks the run owed", async () => {
    pinNow(SETTLES.first - 1);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({
      durationS: 2 * 3600,
      lat: 43.01,
      lng: -73.01,
    });

    expect(await attachObservation(runId)).toBe("awaiting-hours");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await cachedBuckets(43.01)).toStrictEqual([]);
    // Inserted as `none`: the attempt is what marks it owed.
    expect(await statusOf(runId)).toBe("pending");
  });

  it("settles an hour exactly two hours after it ends, not a second before", async () => {
    pinNow(SETTLES.first);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({
      durationS: 2 * 3600,
      lat: 43.02,
      lng: -73.02,
    });

    expect(await attachObservation(runId)).toBe("awaiting-hours");

    expect(askedEpochs(fetchSpy)).toStrictEqual([OBSERVATION_HOUR_EPOCH]);
    expect(await cachedBuckets(43.02)).toStrictEqual([START_BUCKET]);
    expect(await statusOf(runId)).toBe("pending");
  });

  it("attaches the settled hours and leaves the rest owed", async () => {
    pinNow(SETTLES.last - 1);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({
      durationS: 2 * 3600,
      lat: 43.03,
      lng: -73.03,
    });

    expect(await attachObservation(runId)).toBe("awaiting-hours");

    expect(askedEpochs(fetchSpy)).toStrictEqual([
      OBSERVATION_HOUR_EPOCH,
      OBSERVATION_HOUR_EPOCH + 3600,
    ]);
    expect(await cachedBuckets(43.03)).toStrictEqual([
      START_BUCKET,
      START_BUCKET + 1,
    ]);
    expect(await statusOf(runId)).toBe("pending");
  });

  it("shows the settled hours' conditions while the last one is owed", async () => {
    // The runner sees conditions at once: the start hour, and the span so
    // far. The span widens when the cron fills the last hour.
    pinNow(SETTLES.last - 1);
    mockVisualCrossing();
    const run = {
      id: await insertRun({ durationS: 2 * 3600, lat: 43.04, lng: -73.04 }),
      lat: 43.04,
      lng: -73.04,
      startedAt: OBSERVATION_HOUR_EPOCH,
      durationS: 2 * 3600,
    };
    await attachObservation(run.id);

    const conditions = await observationsForRuns([run]);

    expect(conditions.get(run.id)).toMatchObject({
      tempC: -4.8,
      span: { minTempC: -4.8, maxTempC: -3.9 },
    });
  });

  it("finishes the run once its last hour settles, asking only for that hour", async () => {
    pinNow(SETTLES.second);
    const first = mockVisualCrossing();
    const runId = await insertRun({
      durationS: 2 * 3600,
      lat: 43.05,
      lng: -73.05,
    });
    await attachObservation(runId);
    expect(askedEpochs(first)).toHaveLength(2);
    vi.restoreAllMocks();

    pinNow(SETTLES.last);
    const second = mockVisualCrossing();
    expect(await attachObservation(runId)).toBe("attached");

    expect(askedEpochs(second)).toStrictEqual([
      OBSERVATION_HOUR_EPOCH + 2 * 3600,
    ]);
    expect(await statusOf(runId)).toBe("attached");
  });

  it("still fetches a run's later hours when its start was already cached", async () => {
    // The start hour being someone else's cache hit used to settle the
    // run there and then, so its later hours were never asked for.
    await upsertRealObservation(
      { latR: 43.06, lngR: -73.06, hourBucket: START_BUCKET },
      {
        tempC: 5,
        feelsLikeC: 3,
        humidity: 70,
        windKph: 10,
        precipMm: 0,
        condition: "clear",
      },
    );
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ durationS: 3600, lat: 43.06, lng: -73.06 });

    expect(await attachObservation(runId)).toBe("attached");

    expect(askedEpochs(fetchSpy)).toStrictEqual([
      OBSERVATION_HOUR_EPOCH + 3600,
    ]);
  });

  it("still fetches an hour a zone lookup asked about, once it settles", async () => {
    // A place saved at 07:10, then a run there at 07:00 attached once
    // that hour settles: the run gets the settled hour, not the reading
    // the zone lookup was answered with while the hour was in progress.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date((OBSERVATION_HOUR_EPOCH + 600) * 1000));
    mockVisualCrossing();
    await timeZoneAt(43.07, -73.07, spendNothing);
    vi.restoreAllMocks();

    vi.setSystemTime(new Date(SETTLES.first * 1000));
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ durationS: 1800, lat: 43.07, lng: -73.07 });

    expect(await attachObservation(runId)).toBe("attached");

    expect(askedEpochs(fetchSpy)).toStrictEqual([OBSERVATION_HOUR_EPOCH]);
    expect(await cachedBuckets(43.07)).toStrictEqual([START_BUCKET]);
  });
});

async function spendAll(userId: string): Promise<void> {
  await coreDb()
    .insert(rateLimits)
    .values(
      countRow("weather-runner", userId, WEATHER_CALLS_PER_DAY, nowSeconds()),
    );
}

async function spentBy(userId: string): Promise<number | undefined> {
  const [row] = await coreDb()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.subject, userId));
  return row?.count;
}

describe("the runner's weather budget (SA-M13)", () => {
  it("counts each hour fetched for the runner, and nothing for a cached one", async () => {
    const userId = newUlid();
    mockVisualCrossing();
    const first = await insertRun({ userId, lat: 51.11, lng: -71.11 });
    await attachObservation(first);
    expect(await spentBy(userId)).toBe(1);

    const again = await insertRun({ userId, lat: 51.11, lng: -71.11 });
    await attachObservation(again);
    expect(await statusOf(again)).toBe("attached");
    expect(await spentBy(userId)).toBe(1);
  });

  it("asks the provider nothing once the runner's day's budget is spent, and leaves the run pending", async () => {
    silenceWarn();
    const userId = newUlid();
    await spendAll(userId);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ userId, lat: 51.22, lng: -71.22 });

    expect(await attachObservation(runId)).toBe("budget-spent");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("pending");
  });

  it("holds the hourly retry to the same budget", async () => {
    silenceWarn();
    const userId = newUlid();
    await spendAll(userId);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({
      userId,
      lat: 51.33,
      lng: -71.33,
      weatherStatus: "pending",
    });

    await retryPendingWeather(nothing);

    const asked = fetchSpy.mock.calls.filter(([input]) =>
      requestUrl(input).href.includes("51.33"),
    );
    expect(asked).toStrictEqual([]);
    expect(await statusOf(runId)).not.toBe("attached");
  });

  it("leaves another runner's budget alone", async () => {
    const spent = newUlid();
    await spendAll(spent);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertRun({ lat: 51.44, lng: -71.44 });

    expect(await attachObservation(runId)).toBe("attached");
    expect(fetchSpy).toHaveBeenCalled();
  });
});

/**
 * The provider's answer, after `meanwhile` lands: the runner retiming the
 * run while this attach waits on the hours it read the run for.
 */
function answeringAfter(meanwhile: () => Promise<unknown>) {
  const fetchSpy = mockVisualCrossing();
  const answer = fetchSpy.getMockImplementation();
  if (answer === undefined) throw new Error("the fixture answers nothing");
  fetchSpy.mockImplementationOnce(async (input, init) => {
    await meanwhile();
    return answer(input, init);
  });
  return fetchSpy;
}

function retimed(runId: Ulid, set: Partial<typeof runs.$inferInsert>) {
  return () => coreDb().update(runs).set(set).where(eq(runs.id, runId));
}

describe("a run retimed while its hours were fetched (design 278)", () => {
  it("stays pending when it was moved to a new start, for the cron to settle", async () => {
    const runId = await insertRun({ lat: 61.25, lng: 21.25 });
    answeringAfter(
      retimed(runId, {
        startedAt: OBSERVATION_HOUR_EPOCH + 3600,
        weatherStatus: "pending",
      }),
    );

    await attachObservation(runId);

    expect(await statusOf(runId)).toBe("pending");
  });

  it("stays pending when its length changed", async () => {
    const runId = await insertRun({ lat: 62.25, lng: 22.25 });
    answeringAfter(
      retimed(runId, { durationS: 2400, weatherStatus: "pending" }),
    );

    await attachObservation(runId);

    expect(await statusOf(runId)).toBe("pending");
  });

  it("does not put back to pending a run another attach settled at its new start", async () => {
    silenceWarn();
    const runId = await insertRun({ lat: 63.25, lng: 23.25 });
    const fetchSpy = mockFetchJson({ unexpected: "shape" });
    fetchSpy.mockImplementationOnce(async () => {
      await retimed(runId, {
        startedAt: OBSERVATION_HOUR_EPOCH + 3600,
        weatherStatus: "attached",
      })();
      return Response.json({ unexpected: "shape" });
    });

    expect(await attachObservation(runId)).toBe("pending");

    expect(await statusOf(runId)).toBe("attached");
  });

  it.each(["attached", "manual"] as const)(
    "does not put back to pending a run found %s when its own hours fail",
    async (weatherStatus) => {
      silenceWarn();
      const runId = await insertRun({ lat: 65.25, lng: 25.25 });
      const fetchSpy = mockFetchJson({ unexpected: "shape" });
      fetchSpy.mockImplementationOnce(async () => {
        await retimed(runId, { weatherStatus })();
        return Response.json({ unexpected: "shape" });
      });

      expect(await attachObservation(runId)).toBe("pending");

      expect(await statusOf(runId)).toBe(weatherStatus);
    },
  );

  it("still attaches a run nobody moved", async () => {
    const runId = await insertRun({ lat: 64.25, lng: 24.25 });
    const fetchSpy = answeringAfter(() => Promise.resolve());

    await attachObservation(runId);

    expect(fetchSpy).toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("attached");
  });
});
