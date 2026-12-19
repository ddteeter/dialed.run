import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WeatherObservation } from "../../../src/lib/contracts";
import { homeConditions } from "../../../src/modules/call/request/conditions";
import type { ForecastFetch } from "../../../src/modules/call/request";
import { aRunner, aStranger, resetTables } from "./fixtures";

/**
 * The hour's conditions at the runner's home place. The fetch is handed
 * in (design 303, Q2), so these tests hand in their own.
 */
beforeEach(async () => {
  await resetTables();
});

/**
2026-01-15 14:00 UTC, in epoch seconds.
*/
const HOUR = 1_768_485_600;

const FORECAST: WeatherObservation = {
  tempC: 3.5,
  feelsLikeC: -1.25,
  humidity: 80,
  windKph: 22,
  precipMm: 0.6,
  condition: "Overcast",
};

function deps(fetch: ForecastFetch) {
  return { fetch: vi.fn(fetch), report: vi.fn() };
}

describe("homeConditions", () => {
  it("asks for the runner's home place at the hour, and answers with the forecast's four fields", async () => {
    const userId = await aRunner({ lat: 44.98, lng: -93.27 });
    const forecast = deps(() => Promise.resolve(FORECAST));

    const conditions = await homeConditions(userId, HOUR, forecast);

    expect(conditions).toStrictEqual({
      kind: "forecast",
      tempC: 3.5,
      feelsLikeC: -1.25,
      precipMm: 0.6,
      windKph: 22,
    });
    expect(forecast.fetch.mock.calls).toStrictEqual([
      [44.98, -93.27, new Date("2026-01-15T14:00:00.000Z")],
    ]);
    expect(forecast.report).not.toHaveBeenCalled();
  });

  it("reads the asking runner's place, not another's", async () => {
    await aRunner({ lat: 1, lng: 2 });
    const userId = await aRunner({ lat: 51.5, lng: -0.12 });
    const forecast = deps(() => Promise.resolve(FORECAST));

    await homeConditions(userId, HOUR, forecast);

    expect(
      forecast.fetch.mock.calls.map(([lat, lng]) => [lat, lng]),
    ).toStrictEqual([[51.5, -0.12]]);
  });

  it("answers no forecast when the fetch throws, and reports what it threw (laws 5 and 7)", async () => {
    const userId = await aRunner({ lat: 44.98, lng: -93.27 });
    const failure = new Error("the provider is down");
    const forecast = deps(() => Promise.reject(failure));

    const conditions = await homeConditions(userId, HOUR, forecast);

    expect(conditions).toStrictEqual({ kind: "none" });
    expect(forecast.report.mock.calls).toStrictEqual([[failure]]);
  });

  it.each([
    ["no place", {}],
    ["a latitude and no longitude", { lat: 44.98 }],
    ["a longitude and no latitude", { lng: -93.27 }],
  ])(
    "answers no forecast for a runner with %s, and asks for none",
    async (_what, profile) => {
      const userId = await aRunner(profile);
      const forecast = deps(() => Promise.resolve(FORECAST));

      const conditions = await homeConditions(userId, HOUR, forecast);

      expect(conditions).toStrictEqual({ kind: "none" });
      expect(forecast.fetch).not.toHaveBeenCalled();
      expect(forecast.report).not.toHaveBeenCalled();
    },
  );

  it("answers no forecast for a runner with no profile row, and asks for none", async () => {
    const forecast = deps(() => Promise.resolve(FORECAST));

    const conditions = await homeConditions(aStranger(), HOUR, forecast);

    expect(conditions).toStrictEqual({ kind: "none" });
    expect(forecast.fetch).not.toHaveBeenCalled();
    expect(forecast.report).not.toHaveBeenCalled();
  });

  it.each([
    [90, 180],
    [-90, -180],
  ])("takes a place at the edge of the map: %d, %d", async (lat, lng) => {
    const userId = await aRunner({ lat, lng });
    const forecast = deps(() => Promise.resolve(FORECAST));

    const conditions = await homeConditions(userId, HOUR, forecast);

    expect(conditions).toMatchObject({ kind: "forecast" });
    expect(
      forecast.fetch.mock.calls.map(([atLat, atLng]) => [atLat, atLng]),
    ).toStrictEqual([[lat, lng]]);
  });

  it.each([
    [90.5, 0],
    [-90.5, 0],
    [0, 180.5],
    [0, -180.5],
  ])(
    "answers no forecast for a place off the map, and asks for none: %d, %d",
    async (lat, lng) => {
      const userId = await aRunner({ lat, lng });
      const forecast = deps(() => Promise.resolve(FORECAST));

      const conditions = await homeConditions(userId, HOUR, forecast);

      expect(conditions).toStrictEqual({ kind: "none" });
      expect(forecast.fetch).not.toHaveBeenCalled();
    },
  );

  it("takes the equator and the meridian for a place", async () => {
    const userId = await aRunner({ lat: 0, lng: 0 });
    const forecast = deps(() => Promise.resolve(FORECAST));

    const conditions = await homeConditions(userId, HOUR, forecast);

    expect(conditions).toMatchObject({ kind: "forecast" });
    expect(
      forecast.fetch.mock.calls.map(([lat, lng]) => [lat, lng]),
    ).toStrictEqual([[0, 0]]);
  });
});
