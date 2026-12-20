import { describe, expect, it, vi } from "vitest";

import type { ClimatePlace } from "../../src/lib/contracts";
import { LAST_SECOND } from "../../src/lib/sized";
import {
  ANSWER_MAX_BYTES,
  CONDITIONS_MAX,
  READING_MAX,
  WeatherUnavailableError,
  createVisualCrossingProvider,
} from "../../src/modules/weather/provider/visual-crossing";
import {
  visualCrossingCurrentBody,
  visualCrossingHours,
  visualCrossingObservationFixture,
} from "./fixtures/visual-crossing-observation";
import {
  visualCrossingSummerStatsFixture,
  visualCrossingWinterStatsFixture,
} from "./fixtures/visual-crossing-stats";

function jsonFetch(body: unknown, status = 200): typeof fetch {
  return vi.fn(() => Promise.resolve(Response.json(body, { status })));
}

describe("visual crossing adapter (103)", () => {
  it("zod-parses a fixture response and maps its current conditions", async () => {
    const fetchImpl = jsonFetch(visualCrossingObservationFixture);
    const provider = createVisualCrossingProvider("test-key", fetchImpl);

    // 07:03 — Visual Crossing answers with the 07:00 hour.
    const at = new Date(1_768_485_780 * 1000);
    const observation = await provider.observation(44.98, -93.27, at);

    expect(observation).toEqual({
      tempC: -4.8,
      feelsLikeC: -9.7,
      humidity: 80.1,
      windKph: 14.2,
      precipMm: 0.2,
      condition: "Overcast",
      // R-96: the zone at the response root, which used to be stripped.
      timeZone: "America/Chicago",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("carries no zone when the response names none", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ ...visualCrossingObservationFixture, timezone: undefined }),
    );
    const observation = await provider.observation(
      44.98,
      -93.27,
      new Date(1_768_485_780 * 1000),
    );
    expect(observation).not.toHaveProperty("timeZone");
  });

  it("drops a zone Intl would reject, and keeps the weather", async () => {
    // Degrade, don't fail (law 5): an unusable label costs the run its
    // local date, never its observation.
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({
        ...visualCrossingObservationFixture,
        timezone: "Mars/Olympus_Mons",
      }),
    );
    const observation = await provider.observation(
      44.98,
      -93.27,
      new Date(1_768_485_780 * 1000),
    );
    expect(observation).not.toHaveProperty("timeZone");
    expect(observation.condition).toBe("Overcast");
  });

  it("defaults a null precip field to 0", async () => {
    const fetchImpl = jsonFetch(
      visualCrossingCurrentBody(visualCrossingHours[2]),
    );
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    const at = new Date(1_768_489_200 * 1000); // 08:00 hour, no precip key
    const observation = await provider.observation(44.98, -93.27, at);
    expect(observation.precipMm).toBe(0);
  });

  it("forecast() shares the same Timeline query as observation()", async () => {
    const fetchImpl = jsonFetch(
      visualCrossingCurrentBody(visualCrossingHours[0]),
    );
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    const at = new Date(1_768_482_000 * 1000);
    const observation = await provider.forecast(44.98, -93.27, at);
    expect(observation.condition).toBe("Clear");
  });

  it("a malformed body is a retryable error, not a crash", async () => {
    const fetchImpl = jsonFetch({ not: "the expected shape" });
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await expect(
      provider.observation(44.98, -93.27, new Date()),
    ).rejects.toBeInstanceOf(WeatherUnavailableError);
  });

  it("a non-2xx response is a retryable error", async () => {
    const fetchImpl = jsonFetch({ message: "rate limited" }, 429);
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await expect(
      provider.observation(44.98, -93.27, new Date()),
    ).rejects.toBeInstanceOf(WeatherUnavailableError);
  });

  it("a missing API key fails without ever calling fetch", async () => {
    const fetchImpl = jsonFetch(visualCrossingObservationFixture);
    const provider = createVisualCrossingProvider(undefined, fetchImpl);
    await expect(
      provider.observation(44.98, -93.27, new Date()),
    ).rejects.toBeInstanceOf(WeatherUnavailableError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

/**
 * The adapter's edges: the request it builds, and every way it refuses.
 *
 * Everything below was a surviving mutant. The query parameters could all
 * be emptied — `unitGroup=metric` in particular, which is the difference
 * between storing Celsius and storing Fahrenheit with a Celsius label —
 * and every error message could be blanked, because the tests only ever
 * asserted the error's *class*. A `WeatherUnavailableError` saying nothing
 * is what an operator gets at 3am.
 */
/**
Awaits a call that must fail, and hands back the adapter's own error.
*/
async function rejectionFrom(
  call: Promise<unknown>,
): Promise<WeatherUnavailableError> {
  try {
    await call;
  } catch (error) {
    if (error instanceof WeatherUnavailableError) return error;
    throw error;
  }
  throw new Error("expected the provider to reject");
}

async function failureFrom(
  body: unknown,
  options: { status?: number; apiKey?: string | undefined } = {},
): Promise<WeatherUnavailableError> {
  // `in` rather than a default: an explicit `apiKey: undefined` is the
  // case under test, and a destructuring default would quietly replace it.
  const apiKey = "apiKey" in options ? options.apiKey : "test-key";
  const provider = createVisualCrossingProvider(
    apiKey,
    jsonFetch(body, options.status ?? 200),
  );
  return rejectionFrom(
    provider.observation(44.98, -93.27, new Date(1_768_485_600 * 1000)),
  );
}

/**
The URL a fetch was called with, whatever shape the caller passed it in.
*/
function urlOf(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  if (input instanceof Request) return new URL(input.url);
  return new URL(input);
}

describe("the request the adapter builds", () => {
  it("asks for one metric record at the run's moment, with the key", async () => {
    const fetchImpl = jsonFetch(visualCrossingObservationFixture);
    const provider = createVisualCrossingProvider("secret-key", fetchImpl);

    await provider.observation(44.98, -93.27, new Date(1_768_485_780_250));

    const [input = "https://example.invalid", init] =
      vi.mocked(fetchImpl).mock.calls[0] ?? [];
    const asUrl = urlOf(input);
    // The moment in epoch seconds, not a date: a day is 24 records, and a
    // local date-time would be read in the place's zone, which the adapter
    // does not know yet. Whole seconds — Timeline takes no fraction.
    expect(asUrl.pathname).toMatch(/\/44\.98,-93\.27\/1768485780$/);
    // `metric` is the whole reason the numbers mean what the schema says.
    expect(asUrl.searchParams.get("unitGroup")).toBe("metric");
    // `current` is what makes it one record rather than twenty-four
    // (OPS-6): without it the answer carries the whole day's hours.
    expect(asUrl.searchParams.get("include")).toBe("current");
    expect(asUrl.searchParams.get("contentType")).toBe("json");
    expect(asUrl.searchParams.get("key")).toBe("secret-key");
    // Law 4: every outbound fetch is bounded.
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("the adapter says why it is unavailable", () => {
  it("names itself", async () => {
    const error = await failureFrom({ not: "the expected shape" });
    expect(error.name).toBe("WeatherUnavailableError");
  });

  it("says the key is missing rather than blaming the upstream", async () => {
    const unset = await failureFrom({}, { apiKey: undefined });
    expect(unset.message).toMatch(/VISUAL_CROSSING_API_KEY/);
    // An unset secret reads as an empty string as often as undefined, and
    // an empty key produces a 401 that looks like an outage.
    const empty = await failureFrom({}, { apiKey: "" });
    expect(empty.message).toMatch(/VISUAL_CROSSING_API_KEY/);
  });

  it("reports the status code it got back", async () => {
    const error = await failureFrom(
      { message: "rate limited" },
      { status: 429 },
    );
    expect(error.message).toMatch(/429/);
  });

  it("distinguishes a malformed body from a bad status, and keeps the cause", async () => {
    const error = await failureFrom({ not: "the expected shape" });
    expect(error.message).toMatch(/failed validation/);
    expect(error.cause).toBeDefined();
  });

  it("refuses a day of hours where one record was asked for", async () => {
    // The old, 24-record answer: parsing it now would mean the request
    // lost its `include=current` and is billing a day again.
    const error = await failureFrom({
      timezone: "America/Chicago",
      days: [{ datetime: "2026-01-15", hours: [...visualCrossingHours] }],
    });
    expect(error.message).toMatch(/failed validation/);
  });

  it("reports an hour that maps to an impossible observation", async () => {
    // Visual Crossing's own shape is satisfied — `humidity` is a number —
    // but 150% is outside the contract, and the mapped-observation parse
    // is the second gate that catches it.
    const error = await failureFrom(
      visualCrossingCurrentBody({ ...visualCrossingHours[1], humidity: 150 }),
    );
    expect(error.message).toMatch(/invalid observation/);
    expect(error.cause).toBeDefined();
  });

  it("wraps a transport failure by the rejection's name alone, never its message", async () => {
    // What the runtime rejects a redirect loop with: the request's URL,
    // query string and all.
    const boom = new TypeError(
      "Too many redirects: https://weather.visualcrossing.com/x?key=test-key",
    );
    const provider = createVisualCrossingProvider("test-key", () =>
      Promise.reject(boom),
    );

    const error = await rejectionFrom(
      provider.observation(44.98, -93.27, new Date()),
    );
    expect(error).toBeInstanceOf(WeatherUnavailableError);
    expect(error.message).toBe(
      "Visual Crossing observation request failed: TypeError",
    );
    expect(error.cause).toBeUndefined();
    expect(
      JSON.stringify(error, Object.getOwnPropertyNames(error)),
    ).not.toContain("test-key");
  });

  it("names a rejection that is not an Error by its type", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      vi.fn<typeof fetch>().mockRejectedValue(new Response()),
    );

    const error = await rejectionFrom(
      provider.observation(44.98, -93.27, new Date()),
    );
    expect(error.message).toBe(
      "Visual Crossing observation request failed: object",
    );
  });
});

/**
An hour with one of its fields replaced.
*/
function hourWith(overrides: Record<string, unknown>) {
  return visualCrossingCurrentBody({ ...visualCrossingHours[1], ...overrides });
}

/**
A body padded with spaces, which JSON allows, to exactly `bytes`.
*/
function paddedFetch(body: unknown, bytes: number): typeof fetch {
  const text = JSON.stringify(body);
  return vi.fn(() => Promise.resolve(new Response(text.padEnd(bytes, " "))));
}

describe("what an hour in the answer may hold", () => {
  it.each([["temp"], ["feelslike"], ["humidity"], ["windspeed"], ["precip"]])(
    "reads a %s up to the largest reading, for the observation to judge",
    async (field) => {
      // Past the hour's own limit the answer is refused; at it, the
      // observation's limits are the gate, as for any reading.
      const atLimit = await failureFrom(hourWith({ [field]: READING_MAX }));
      expect(atLimit.message).toMatch(/invalid observation/);
      const over = await failureFrom(hourWith({ [field]: READING_MAX + 1 }));
      expect(over.message).toMatch(/failed validation/);
    },
  );

  it("reads the sky's words up to their limit, for the observation to judge", async () => {
    const atLimit = await failureFrom(
      hourWith({ conditions: "c".repeat(CONDITIONS_MAX) }),
    );
    expect(atLimit.message).toMatch(/invalid observation/);
    const over = await failureFrom(
      hourWith({ conditions: "c".repeat(CONDITIONS_MAX + 1) }),
    );
    expect(over.message).toMatch(/failed validation/);
  });

  it("takes an hour at the last second a date holds, and none past it", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch(hourWith({ datetimeEpoch: LAST_SECOND })),
    );
    const observation = await provider.observation(44.98, -93.27, new Date());
    expect(observation.condition).toBe("Overcast");

    const over = await failureFrom(
      hourWith({ datetimeEpoch: LAST_SECOND + 1 }),
    );
    expect(over.message).toMatch(/failed validation/);
  });

  it.each([
    ["longer than any zone's name", "Z".repeat(65)],
    ["not text", 7],
  ])("drops a zone that is %s, and keeps the weather", async (_, timezone) => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ ...visualCrossingObservationFixture, timezone }),
    );
    const observation = await provider.observation(44.98, -93.27, new Date());
    expect(observation).not.toHaveProperty("timeZone");
    expect(observation.condition).toBe("Overcast");
  });
});

describe("how much of the answer is read", () => {
  it("reads an answer as long as its limit, and no further", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      paddedFetch(visualCrossingObservationFixture, ANSWER_MAX_BYTES),
    );
    const observation = await provider.observation(44.98, -93.27, new Date());
    expect(observation.condition).toBe("Overcast");

    const over = createVisualCrossingProvider(
      "test-key",
      paddedFetch(visualCrossingObservationFixture, ANSWER_MAX_BYTES + 1),
    );
    const error = await rejectionFrom(
      over.observation(44.98, -93.27, new Date()),
    );
    expect(error.message).toBe(
      `Visual Crossing observation response exceeded ${String(ANSWER_MAX_BYTES)} bytes`,
    );
  });

  it("stops reading an answer that never ends", async () => {
    const kilobyte = new Uint8Array(1024).fill(32);
    const pulls = { count: 0 };
    const endless: typeof fetch = () =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            pull: (controller) => {
              pulls.count += 1;
              controller.enqueue(kilobyte);
            },
          }),
        ),
      );
    const provider = createVisualCrossingProvider("test-key", endless);

    const error = await rejectionFrom(
      provider.climateNormals({ kind: "label", label: "Omaha" }),
    );

    expect(error.message).toBe(
      `Visual Crossing stats response exceeded ${String(ANSWER_MAX_BYTES)} bytes`,
    );
    const over = ANSWER_MAX_BYTES / kilobyte.byteLength + 1;
    expect(pulls.count).toBeGreaterThanOrEqual(over);
    expect(pulls.count).toBeLessThanOrEqual(over + 2);
  });
});

/**
 * The adapter always passes a `URL`, so narrow to it rather than
 * stringifying a `RequestInfo` union — which is what
 * `no-base-to-string` is warning about.
 */
const normals = (mean: number) =>
  jsonFetch({
    days: [{ normal: { tempmin: [mean, mean, mean], tempmax: [0, 0, 0] } }],
  });

function requestedUrls(fetchImpl: typeof fetch): URL[] {
  return vi.mocked(fetchImpl).mock.calls.map(([input]) => {
    if (!(input instanceof URL)) throw new TypeError("expected a URL");
    return input;
  });
}

function statsFetch(): typeof fetch {
  // Winter probe first, then summer — the order the adapter asks in.
  const bodies = [
    visualCrossingWinterStatsFixture,
    visualCrossingSummerStatsFixture,
  ];
  let call = 0;
  return vi.fn(() => {
    const body = bodies[call];
    call += 1;
    return Promise.resolve(Response.json(body));
  });
}

const MINNEAPOLIS: ClimatePlace = {
  kind: "coordinates",
  lat: 44.98,
  lng: -93.27,
};
const SYDNEY: ClimatePlace = { kind: "coordinates", lat: -33.87, lng: 151.21 };

describe("visual crossing climate normals (105)", () => {
  it("asks about a typed place by name, encoded for the path", async () => {
    // R-59: the endpoint geocodes a label itself. The label is a runner's
    // own text landing in a URL path, so a `/` or a `,` in it must not be
    // read as structure — the encoded form is what leaves the adapter.
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await provider.climateNormals({ kind: "label", label: "Omaha, NE/US" });

    const segments = requestedUrls(fetchImpl).map((url) =>
      url.pathname.split("/").at(-2),
    );
    expect(segments).toStrictEqual([
      "Omaha%2C%20NE%2FUS",
      "Omaha%2C%20NE%2FUS",
    ]);
  });

  it("asks about coordinates as lat,lng", async () => {
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await provider.climateNormals(MINNEAPOLIS);

    const segments = requestedUrls(fetchImpl).map((url) =>
      url.pathname.split("/").at(-2),
    );
    expect(segments).toStrictEqual(["44.98,-93.27", "44.98,-93.27"]);
  });

  it("reads the mean of each triple, not the extreme", async () => {
    // `[min, mean, max]` — index 1. Taking index 0 would make every place
    // look arctic, which is the kind of wrong that still produces a
    // plausible-looking band.
    const provider = createVisualCrossingProvider("test-key", statsFetch());

    expect(await provider.climateNormals(MINNEAPOLIS)).toStrictEqual({
      winterLowC: -12.1,
      summerHighC: 28.7,
    });
  });

  it("asks for stats, and sends no elements filter", async () => {
    // Both are load-bearing and both were found by probing: `normals` is
    // accepted and returns nothing, and an `elements=` filter strips the
    // `normal` block even when `normal` is named in it.
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await provider.climateNormals(MINNEAPOLIS);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    for (const url of requestedUrls(fetchImpl)) {
      expect(url.searchParams.get("include")).toBe("stats");
      expect(url.searchParams.has("elements")).toBe(false);
      expect(url.searchParams.get("unitGroup")).toBe("metric");
    }
  });

  it("probes mid-January and mid-July of the current year", async () => {
    // The year is irrelevant to the `normal` block (measured: 2025, 2027
    // and 2029 answer identically), so it is read from the clock rather
    // than pinned — a pinned year reads as a time bomb even when it is not.
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider(
      "test-key",
      fetchImpl,
      () => new Date("2031-09-16T12:00:00Z"),
    );
    await provider.climateNormals(MINNEAPOLIS);

    const dates = requestedUrls(fetchImpl).map((url) =>
      url.pathname.split("/").at(-1),
    );
    expect(dates).toStrictEqual(["2031-01-15", "2031-07-15"]);
  });

  it("reads the year from the real clock when none is injected", async () => {
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider("test-key", fetchImpl);
    await provider.climateNormals(MINNEAPOLIS);

    const year = String(new Date().getUTCFullYear());
    const dates = requestedUrls(fetchImpl).map((url) =>
      url.pathname.split("/").at(-1),
    );
    expect(dates).toStrictEqual([`${year}-01-15`, `${year}-07-15`]);
  });

  it("takes the colder low and the warmer high whichever probe found them", async () => {
    // Southern hemisphere: the "winter" probe lands in summer. The naming
    // is northern shorthand; the maths only cares which is colder.
    const swapped = [
      visualCrossingSummerStatsFixture,
      visualCrossingWinterStatsFixture,
    ];
    let call = 0;
    const fetchImpl = vi.fn(() => {
      const body = swapped[call];
      call += 1;
      return Promise.resolve(Response.json(body));
    });
    const provider = createVisualCrossingProvider("test-key", fetchImpl);

    expect(await provider.climateNormals(SYDNEY)).toStrictEqual({
      winterLowC: -12.1,
      summerHighC: 28.7,
    });
  });

  it("refuses a response with no normal block rather than guessing", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ days: [{ datetime: "2027-01-15" }] }),
    );

    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      WeatherUnavailableError,
    );
  });

  it("refuses without a key, before reaching the network", async () => {
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider(undefined, fetchImpl);

    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      WeatherUnavailableError,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a non-2xx answer, naming which read failed", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ message: "over quota" }, 429),
    );

    // The exact sentence, not just the class: the noun in it is what tells
    // a reader whether the observation read or the stats read broke, and
    // asserting only `toThrow(WeatherUnavailableError)` lets it go empty.
    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      "Visual Crossing stats responded 429",
    );
  });

  it("names the observation read when that one fails", async () => {
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ message: "nope" }, 500),
    );

    await expect(
      provider.observation(44.98, -93.27, new Date()),
    ).rejects.toThrow("Visual Crossing observation responded 500");
  });

  it("refuses an empty key the same as a missing one", async () => {
    // An unset secret arrives as "" at least as often as undefined, and
    // the difference between them is invisible at the call site.
    const fetchImpl = statsFetch();
    const provider = createVisualCrossingProvider("", fetchImpl);

    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      "VISUAL_CROSSING_API_KEY is not configured",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses more days than the one it asked for", async () => {
    const [day] = visualCrossingWinterStatsFixture.days;
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ days: [day, day] }),
    );

    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      "Visual Crossing stats response failed validation",
    );
  });

  it("reads a normal as a temperature, and nothing past one", async () => {
    for (const mean of [150, -150]) {
      const provider = createVisualCrossingProvider("test-key", normals(mean));
      const read = await provider.climateNormals(MINNEAPOLIS);
      expect(Math.abs(read.winterLowC)).toBe(150);
    }
    for (const mean of [150.5, -150.5]) {
      const provider = createVisualCrossingProvider("test-key", normals(mean));
      await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
        "Visual Crossing stats response failed validation",
      );
    }
  });

  it("refuses a response whose days list is empty", async () => {
    // Distinct from "no normal block": an empty list parses under a looser
    // schema and then reads `undefined.normal`, which is a TypeError rather
    // than the adapter's own refusal.
    const provider = createVisualCrossingProvider(
      "test-key",
      jsonFetch({ days: [] }),
    );

    await expect(provider.climateNormals(MINNEAPOLIS)).rejects.toThrow(
      "Visual Crossing stats response failed validation",
    );
  });
});
