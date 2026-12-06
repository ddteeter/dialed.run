import { describe, expect, it } from "vitest";

import type { AttachContext } from "../../src/modules/feed/attach/attach-context";
import {
  WEATHER_POLL_MS,
  WEATHER_WAIT_MS,
  weatherPollMs,
} from "../../src/modules/feed/attach/weather-wait";

/**
 * How long A2 keeps asking for a run's weather (Round 62 · 351, #1107).
 */
function asked(isWeatherPending: boolean): { context: AttachContext } {
  return {
    context: {
      distanceM: 5000,
      conditions: undefined,
      groups: [],
      entryId: undefined,
      isWeatherPending,
    },
  };
}

describe("weatherPollMs", () => {
  it("asks every ten seconds, for three minutes at most", () => {
    expect(WEATHER_POLL_MS).toBe(10_000);
    expect(WEATHER_WAIT_MS).toBe(3 * 60 * 1000);
  });

  it("asks again while the weather is on its way", () => {
    expect(weatherPollMs(asked(true), 0)).toBe(WEATHER_POLL_MS);
    expect(weatherPollMs(asked(true), WEATHER_WAIT_MS - 1)).toBe(
      WEATHER_POLL_MS,
    );
  });

  it("stops once it has waited three minutes", () => {
    expect(weatherPollMs(asked(true), WEATHER_WAIT_MS)).toBe(false);
    expect(weatherPollMs(asked(true), WEATHER_WAIT_MS * 10)).toBe(false);
  });

  it("stops once there is nothing to wait for, or no run", () => {
    expect(weatherPollMs(asked(false), 0)).toBe(false);
    expect(weatherPollMs({ context: undefined }, 0)).toBe(false);
  });

  it("asks while nothing has come back yet, until the wait is over", () => {
    expect(weatherPollMs(undefined, 0)).toBe(WEATHER_POLL_MS);
    expect(weatherPollMs(undefined, WEATHER_WAIT_MS)).toBe(false);
  });
});
