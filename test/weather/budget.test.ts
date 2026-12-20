import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, describe, expect, it, vi } from "vitest";

import { rateLimits } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  WEATHER_CALLS_PER_DAY,
  WeatherBudgetSpentError,
  isWeatherBudgetSpent,
  runnerWeatherBudget,
  spendNothing,
} from "../../src/modules/weather/budget";
import { climateNormalsFor } from "../../src/modules/weather/normals";
import { timeZoneAtFor } from "../../src/modules/weather/zone";
import { forecastFor } from "../../src/modules/weather";
import { mockVisualCrossing } from "./fixtures/visual-crossing-observation";
import {
  visualCrossingSummerStatsFixture,
  visualCrossingWinterStatsFixture,
} from "./fixtures/visual-crossing-stats";
import { weatherProvider } from "../../src/modules/weather/provider";
import { Uncounted } from "../../src/modules/ops/limits";
import { Counted, spendReceipt } from "../../src/modules/ops/limits/rate-limit";
import { countRow } from "../rate-limit-rows";

/**
 * Each runner's day's budget of provider calls (SA-M13, SA-M27): what
 * every runner-caused lookup spends before it reaches the provider.
 */
const db = drizzle(env.DIALED_CORE);

async function spendAll(userId: string): Promise<void> {
  await db
    .insert(rateLimits)
    .values(
      countRow("weather-runner", userId, WEATHER_CALLS_PER_DAY, nowSeconds()),
    );
}

async function spentBy(userId: string): Promise<number | undefined> {
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.subject, userId));
  return row?.count;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("runnerWeatherBudget", () => {
  it("allows the day's calls, then refuses the next", async () => {
    const userId = newUlid();
    const spend = runnerWeatherBudget(userId);
    for (let n = 0; n < WEATHER_CALLS_PER_DAY; n += 1) await spend();
    await expect(spend()).rejects.toBeInstanceOf(WeatherBudgetSpentError);
    await expect(spend()).rejects.toThrow(
      "The runner's weather budget for the day is spent",
    );
    expect(await spentBy(userId)).toBe(WEATHER_CALLS_PER_DAY + 2);
  });

  it("keeps the count a day, under the runner's id", async () => {
    const userId = newUlid();
    await runnerWeatherBudget(userId)();
    const [row] = await db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, userId));
    expect(row).toMatchObject({ kind: "weather-runner", count: 1 });
    await spendAll(newUlid());
    await expect(runnerWeatherBudget(userId)()).resolves.toBeInstanceOf(
      Counted,
    );
  });

  it("holds a count begun earlier in the day", async () => {
    const userId = newUlid();
    await db
      .insert(rateLimits)
      .values(
        countRow(
          "weather-runner",
          userId,
          WEATHER_CALLS_PER_DAY,
          nowSeconds() - 2 * 60 * 60,
        ),
      );
    await expect(runnerWeatherBudget(userId)()).rejects.toBeInstanceOf(
      WeatherBudgetSpentError,
    );
  });

  it("names a spent budget apart from a provider failure", () => {
    const spent = new WeatherBudgetSpentError();
    expect(spent.name).toBe("WeatherBudgetSpentError");
    expect(isWeatherBudgetSpent(spent)).toBe(true);
    expect(isWeatherBudgetSpent(new Error("provider down"))).toBe(false);
  });

  it("hands back a receipt for the runner's call", async () => {
    const receipt = await runnerWeatherBudget(newUlid())();
    expect(receipt instanceof Counted && receipt.kind).toBe("weather-runner");
  });

  it("counts nothing for a call no runner caused, and says so", async () => {
    await expect(spendNothing()).resolves.toStrictEqual(new Uncounted("cron"));
  });
});

describe("the provider's door", () => {
  it("takes one receipt for one request", async () => {
    const fetchSpy = mockVisualCrossing();
    const receipt = await runnerWeatherBudget(newUlid())();
    const provider = weatherProvider();

    await provider.forecast(receipt, 66.21, 26.21, new Date());
    await expect(
      provider.forecast(receipt, 66.21, 26.21, new Date()),
    ).rejects.toThrow("A weather-runner count spent twice");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("asks one receipt for each request normals make", async () => {
    const fetchSpy = mockVisualCrossing();
    const place = { kind: "coordinates", lat: 44.98, lng: -93.27 } as const;
    const receipt = await runnerWeatherBudget(newUlid())();

    await expect(
      weatherProvider().climateNormals([receipt], place),
    ).rejects.toThrow(new TypeError("Normals make 2 requests, paid for 1"));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("spends each of the receipts normals are paid with", async () => {
    // Winter probe first, then summer: the order the adapter asks in.
    const bodies = [
      visualCrossingWinterStatsFixture,
      visualCrossingSummerStatsFixture,
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json(bodies.shift()))),
    );
    const place = { kind: "coordinates", lat: 44.98, lng: -93.27 } as const;
    const userId = newUlid();
    const receipts = [
      await runnerWeatherBudget(userId)(),
      await runnerWeatherBudget(userId)(),
    ];

    expect(
      await weatherProvider().climateNormals(receipts, place),
    ).toStrictEqual({ winterLowC: -12.1, summerHighC: 28.7 });
    for (const receipt of receipts) {
      expect(() => {
        spendReceipt(receipt, "weather-runner");
      }).toThrow("A weather-runner count spent twice");
    }
  });
});

describe("the runner's lookups, past the budget", () => {
  it("asks the provider nothing for normals or a zone", async () => {
    const userId = newUlid();
    await spendAll(userId);
    const fetchSpy = vi.fn(() => Promise.resolve(Response.json({})));
    vi.stubGlobal("fetch", fetchSpy);

    await expect(
      climateNormalsFor(userId)({
        kind: "coordinates",
        lat: 44.98,
        lng: -93.27,
      }),
    ).rejects.toBeInstanceOf(WeatherBudgetSpentError);
    await expect(timeZoneAtFor(userId)(12.34, 56.78)).rejects.toBeInstanceOf(
      WeatherBudgetSpentError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("spends one for each lookup that reaches the provider", async () => {
    const userId = newUlid();
    // A body the adapter refuses: the call reached the provider all the
    // same, so it is spent.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({}))),
    );
    await expect(timeZoneAtFor(userId)(45.52, -122.68)).rejects.toThrow();
    expect(await spentBy(userId)).toBe(1);
  });
});

/**
 * The reading for now (design 306): the door other modules reach it by
 * counts a call that reaches the provider against the asking runner, and
 * a stored reading against nobody.
 */
describe("forecastFor", () => {
  it("spends one of the runner's calls on a miss and none on a hit", async () => {
    const userId = newUlid();
    const fetchSpy = mockVisualCrossing();
    const now = new Date();

    await forecastFor(userId)(66.11, 26.11, now);
    expect(await spentBy(userId)).toBe(1);

    // Another runner in the same place and hour is served the stored one.
    const neighbour = newUlid();
    await forecastFor(neighbour)(66.11, 26.11, now);
    expect(await spentBy(neighbour)).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("asks nothing once the runner's budget is spent", async () => {
    const userId = newUlid();
    await spendAll(userId);
    const fetchSpy = mockVisualCrossing();

    await expect(
      forecastFor(userId)(66.12, 26.12, new Date()),
    ).rejects.toBeInstanceOf(WeatherBudgetSpentError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
