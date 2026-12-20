import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  weatherForecasts,
  weatherObservations,
} from "../../src/db/schema-weather";
import { env } from "../../src/env";
import {
  WeatherBudgetSpentError,
  spendNothing,
} from "../../src/modules/weather/budget";
import { forecast, sweepForecasts } from "../../src/modules/weather/forecast";
import { upsertRealObservation } from "../../src/modules/weather/store";
import {
  mockVisualCrossing,
  pinNow,
  visualCrossingCurrentBody,
  visualCrossingHours,
} from "./fixtures/visual-crossing-observation";

/**
 * The reading for a place now, from a cache of its own (design 306): never
 * the observation cache, refreshed once it is an hour old, and every
 * provider call counted first.
 */
const weather = drizzle(env.DIALED_WEATHER);
const HOUR = 3600;
// The fixture's 07:00 hour, 2026-01-15, and its bucket.
const SEVEN = visualCrossingHours[1].datetimeEpoch;
const SEVEN_BUCKET = SEVEN / HOUR;
const AT = new Date(SEVEN * 1000);
const counted = spendNothing;

afterEach(() => {
  vi.restoreAllMocks();
});

async function forecastsAt(latR: number) {
  return weather
    .select()
    .from(weatherForecasts)
    .where(eq(weatherForecasts.latR, latR));
}

async function observationsAt(latR: number) {
  return weather
    .select()
    .from(weatherObservations)
    .where(eq(weatherObservations.latR, latR));
}

/**
A reading stored at this place and an hour, fetched `fetchedAt`.
*/
async function storeReading(
  latR: number,
  fetchedAt: number,
  feelsLikeC = 1,
  hourBucket = SEVEN_BUCKET,
): Promise<void> {
  await weather.insert(weatherForecasts).values({
    latR,
    lngR: 40.11,
    hourBucket,
    tempC: 2,
    feelsLikeC,
    humidity: 50,
    windKph: 9,
    precipMm: 0.5,
    condition: "Stored",
    timeZone: "Europe/Oslo",
    fetchedAt,
  });
}

describe("forecast (design 306)", () => {
  it("stores a miss in its own cache and never in the observation cache", async () => {
    pinNow(SEVEN + 60);
    const fetchSpy = mockVisualCrossing();

    const reading = await forecast(80.11, 40.11, AT, counted);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(reading).toStrictEqual({
      tempC: -4.8,
      feelsLikeC: -9.7,
      humidity: 80.1,
      windKph: 14.2,
      precipMm: 0.2,
      condition: "Overcast",
      timeZone: "America/Chicago",
    });
    expect(await forecastsAt(80.11)).toStrictEqual([
      {
        latR: 80.11,
        lngR: 40.11,
        hourBucket: SEVEN_BUCKET,
        tempC: -4.8,
        feelsLikeC: -9.7,
        humidity: 80.1,
        windKph: 14.2,
        precipMm: 0.2,
        condition: "Overcast",
        timeZone: "America/Chicago",
        fetchedAt: SEVEN + 60,
      },
    ]);
    expect(await observationsAt(80.11)).toStrictEqual([]);
  });

  it("stores no zone when the provider names none", async () => {
    pinNow(SEVEN + 60);
    const body = Object.fromEntries(
      Object.entries(visualCrossingCurrentBody(visualCrossingHours[1])).filter(
        ([key]) => key !== "timezone",
      ),
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(Response.json(body)),
    );

    const reading = await forecast(80.12, 40.11, AT, counted);

    expect(reading).not.toHaveProperty("timeZone");
    const [row] = await forecastsAt(80.12);
    expect(row?.timeZone).toBeNull();
  });

  it("never serves a settled observation at the same key as a reading", async () => {
    pinNow(SEVEN + 60);
    await upsertRealObservation(
      { latR: 80.13, lngR: 40.11, hourBucket: SEVEN_BUCKET },
      {
        tempC: 30,
        feelsLikeC: 30,
        humidity: 1,
        windKph: 1,
        precipMm: 0,
        condition: "Observed",
      },
    );
    const fetchSpy = mockVisualCrossing();

    const reading = await forecast(80.13, 40.11, AT, counted);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(reading.condition).toBe("Overcast");
  });

  it("serves a stored reading under an hour old, with no call and no spend", async () => {
    await storeReading(80.14, SEVEN);
    pinNow(SEVEN + HOUR - 1);
    const fetchSpy = mockVisualCrossing();
    const spend = vi.fn(counted);

    const reading = await forecast(80.14, 40.11, AT, spend);

    expect(reading).toStrictEqual({
      tempC: 2,
      feelsLikeC: 1,
      humidity: 50,
      windKph: 9,
      precipMm: 0.5,
      condition: "Stored",
      timeZone: "Europe/Oslo",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
  });

  it("serves only the reading for this place and hour", async () => {
    // The same place an hour earlier, and the next cell east this hour.
    await storeReading(80.2, SEVEN, 1, SEVEN_BUCKET - 1);
    await weather.insert(weatherForecasts).values({
      latR: 80.2,
      lngR: 40.12,
      hourBucket: SEVEN_BUCKET,
      tempC: 2,
      feelsLikeC: 1,
      humidity: 50,
      windKph: 9,
      precipMm: 0,
      condition: "Next door",
      fetchedAt: SEVEN,
    });
    await weather.insert(weatherForecasts).values({
      latR: 80.21,
      lngR: 40.11,
      hourBucket: SEVEN_BUCKET,
      tempC: 2,
      feelsLikeC: 1,
      humidity: 50,
      windKph: 9,
      precipMm: 0,
      condition: "North",
      fetchedAt: SEVEN,
    });
    pinNow(SEVEN + 60);
    const fetchSpy = mockVisualCrossing();

    const reading = await forecast(80.2, 40.11, AT, counted);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(reading.condition).toBe("Overcast");
  });

  it("reads back no zone the runtime does not know", async () => {
    await weather.insert(weatherForecasts).values({
      latR: 80.15,
      lngR: 40.11,
      hourBucket: SEVEN_BUCKET,
      tempC: 2,
      feelsLikeC: 1,
      humidity: 50,
      windKph: 9,
      precipMm: 0,
      condition: "Stored",
      timeZone: "Mars/Olympus_Mons",
      fetchedAt: SEVEN,
    });
    pinNow(SEVEN + 1);

    const reading = await forecast(80.15, 40.11, AT, counted);

    expect(reading).not.toHaveProperty("timeZone");
  });

  it("asks again once the stored reading is an hour old, and replaces it", async () => {
    await storeReading(80.16, SEVEN);
    pinNow(SEVEN + HOUR);
    const fetchSpy = mockVisualCrossing();
    const spend = vi.fn(counted);

    const reading = await forecast(80.16, 40.11, AT, spend);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(spend).toHaveBeenCalledTimes(1);
    expect(reading.condition).toBe("Overcast");
    expect(await forecastsAt(80.16)).toStrictEqual([
      {
        latR: 80.16,
        lngR: 40.11,
        hourBucket: SEVEN_BUCKET,
        tempC: -4.8,
        feelsLikeC: -9.7,
        humidity: 80.1,
        windKph: 14.2,
        precipMm: 0.2,
        condition: "Overcast",
        timeZone: "America/Chicago",
        fetchedAt: SEVEN + HOUR,
      },
    ]);
  });

  it("clears the stored zone when a refresh names none", async () => {
    await storeReading(80.22, SEVEN);
    pinNow(SEVEN + HOUR);
    const body = Object.fromEntries(
      Object.entries(visualCrossingCurrentBody(visualCrossingHours[1])).filter(
        ([key]) => key !== "timezone",
      ),
    );
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(Response.json(body)),
    );

    await forecast(80.22, 40.11, AT, counted);

    const [row] = await forecastsAt(80.22);
    expect(row?.condition).toBe("Overcast");
    expect(row?.timeZone).toBeNull();
  });

  it("never puts an older fetch back over a newer reading", async () => {
    // A slow request that read first lands after a newer one: its read
    // saw the stored row as stale, and its write is stamped older.
    await storeReading(80.17, SEVEN + 2 * HOUR, 9);
    vi.spyOn(Date, "now")
      .mockReturnValueOnce((SEVEN + 4 * HOUR) * 1000)
      .mockReturnValue((SEVEN + HOUR) * 1000);
    mockVisualCrossing();

    await forecast(80.17, 40.11, AT, counted);

    const [row] = await forecastsAt(80.17);
    expect(row).toMatchObject({ feelsLikeC: 9, fetchedAt: SEVEN + 2 * HOUR });
  });

  it("spends before it asks, and asks nothing past a spent budget", async () => {
    pinNow(SEVEN + 60);
    const fetchSpy = mockVisualCrossing();
    const spent = new WeatherBudgetSpentError();

    await expect(
      forecast(80.18, 40.11, AT, () => Promise.reject(spent)),
    ).rejects.toBe(spent);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await forecastsAt(80.18)).toStrictEqual([]);
  });

  it("throws what the provider throws, and stores nothing", async () => {
    pinNow(SEVEN + 60);
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response("down", { status: 503 })),
    );

    await expect(forecast(80.19, 40.11, AT, counted)).rejects.toThrow(
      /responded 503/u,
    );
    expect(await forecastsAt(80.19)).toStrictEqual([]);
  });
});

describe("sweepForecasts", () => {
  it("deletes the hours that have ended and keeps this hour and the next", async () => {
    await storeReading(81.11, SEVEN, 1, SEVEN_BUCKET - 3);
    await storeReading(81.11, SEVEN, 1, SEVEN_BUCKET - 1);
    await storeReading(81.11, SEVEN, 1, SEVEN_BUCKET);
    await storeReading(81.11, SEVEN, 1, SEVEN_BUCKET + 1);

    await sweepForecasts(SEVEN + HOUR - 1);

    const kept = await forecastsAt(81.11);
    expect(
      kept.map((row) => row.hourBucket).toSorted((a, b) => a - b),
    ).toStrictEqual([SEVEN_BUCKET, SEVEN_BUCKET + 1]);
    // Re-runnable (law 1): a second pass finds nothing more.
    await sweepForecasts(SEVEN + HOUR - 1);
    expect(await forecastsAt(81.11)).toHaveLength(2);
  });

  it("works a backlog down a batch at a time, and stops at its passes", async () => {
    for (let index = 1; index <= 5; index += 1) {
      await storeReading(81.12, SEVEN, 1, SEVEN_BUCKET - index);
    }

    // Two passes of two: four go, and the fifth waits for the next firing.
    await sweepForecasts(SEVEN, 2, 2);
    expect(await forecastsAt(81.12)).toHaveLength(1);

    await sweepForecasts(SEVEN, 2, 2);
    expect(await forecastsAt(81.12)).toStrictEqual([]);
  });

  it("sweeps up to the clock's own hour when it is given none", async () => {
    pinNow(SEVEN + 60);
    await storeReading(81.13, SEVEN, 1, SEVEN_BUCKET - 1);
    await storeReading(81.13, SEVEN, 1, SEVEN_BUCKET);

    await sweepForecasts();

    const kept = await forecastsAt(81.13);
    expect(kept.map((row) => row.hourBucket)).toStrictEqual([SEVEN_BUCKET]);
  });
});
