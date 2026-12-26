import { describe, expect, it, vi } from "vitest";

import {
  cityLookupInput,
  cityNotFound,
} from "../../src/lib/contracts/city-lookup";
import type { ResolvedPlace } from "../../src/lib/contracts";
import { lookUpCity } from "../../src/modules/onboarding/place";
import type { CityFinder } from "../../src/modules/onboarding/place";

/**
 * Find (round 26 #12; #967): the cities a typed place could be, found
 * once, when the runner asks. Three answers, because the field does three
 * different things with them — and a failure is reported, never
 * swallowed (laws 6 and 7).
 */
function lookUp(finder: CityFinder) {
  const report = vi.fn();
  const stamp = vi.fn<(place: ResolvedPlace) => Promise<string>>((place) =>
    Promise.resolve(`stamp of ${place.address}`),
  );
  return {
    report,
    stamp,
    answer: lookUpCity({
      label: "Portland",
      timeZone: "America/New_York",
      finder,
      stamp,
      report,
      userId: "u-1",
    }),
  };
}

const OREGON = {
  lat: 45.52,
  lng: -122.68,
  address: "Portland, OR, United States",
  parts: { city: "Portland", region: "Oregon", country: "United States" },
};
const MAINE = {
  lat: 43.66,
  lng: -70.26,
  address: "Portland, ME, United States",
  parts: { city: "Portland", region: "Maine", country: "United States" },
};
const MINNEAPOLIS = {
  city: "Minneapolis",
  region: "Minnesota",
  country: "United States",
};

describe("lookUpCity", () => {
  it("answers found, with each city's name, its parts, where it is and its own stamp, in the finder's order", async () => {
    const finder = vi.fn<CityFinder>(() =>
      Promise.resolve({ cities: [MAINE, OREGON], hasMore: false }),
    );
    const { answer, report, stamp } = lookUp(finder);

    expect(await answer).toStrictEqual({
      kind: "found",
      places: [
        { ...MAINE, stamp: "stamp of Portland, ME, United States" },
        { ...OREGON, stamp: "stamp of Portland, OR, United States" },
      ],
      hasMore: false,
    });
    expect(finder).toHaveBeenCalledWith("Portland", "America/New_York");
    expect(stamp).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
  });

  it("says when more cities matched than the finder gave", async () => {
    const { answer } = lookUp(() =>
      Promise.resolve({ cities: [OREGON], hasMore: true }),
    );
    expect(await answer).toMatchObject({ kind: "found", hasMore: true });
  });

  it("rounds each city's coordinates as a profile's are, and stamps the rounded place", async () => {
    const { answer, stamp } = lookUp(() =>
      Promise.resolve({
        cities: [
          {
            lat: 44.9775,
            lng: -93.2651,
            address: "Minneapolis, MN, United States",
            parts: MINNEAPOLIS,
          },
        ],
        hasMore: false,
      }),
    );

    expect(await answer).toStrictEqual({
      kind: "found",
      places: [
        {
          address: "Minneapolis, MN, United States",
          lat: 44.98,
          lng: -93.27,
          parts: MINNEAPOLIS,
          stamp: "stamp of Minneapolis, MN, United States",
        },
      ],
      hasMore: false,
    });
    expect(stamp).toHaveBeenCalledWith({
      address: "Minneapolis, MN, United States",
      lat: 44.98,
      lng: -93.27,
    });
  });

  it("answers not-found when no city matches, and stamps nothing", async () => {
    const { answer, report, stamp } = lookUp(() =>
      Promise.resolve({ cities: [], hasMore: false }),
    );
    expect(await answer).toStrictEqual({ kind: "not-found" });
    expect(report).not.toHaveBeenCalled();
    expect(stamp).not.toHaveBeenCalled();
  });

  it("reports a failure with context to act on, and answers unavailable", async () => {
    const down = new Error("D1 unavailable");
    const { answer, report } = lookUp(() => Promise.reject(down));

    expect(await answer).toStrictEqual({ kind: "unavailable" });
    expect(report).toHaveBeenCalledTimes(1);
    // Never the label: it is the runner's own words about where they live.
    expect(report).toHaveBeenCalledWith(down, {
      surface: "onboarding.lookUpCity",
      userId: "u-1",
    });
  });
});

describe("cityLookupInput", () => {
  it("takes a trimmed, bounded label and refuses a blank one in the field's words", () => {
    expect(cityLookupInput.parse({ label: "  Austin  " })).toStrictEqual({
      label: "Austin",
    });
    const blank = cityLookupInput.safeParse({ label: " ".repeat(3) });
    expect(blank.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Type the city you run in.",
    ]);
    const long = cityLookupInput.safeParse({ label: "a".repeat(121) });
    expect(long.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Type just the city and its state or country.",
    ]);
    expect(cityLookupInput.safeParse({ label: "a".repeat(120) }).success).toBe(
      true,
    );
  });

  it("takes the browser's time zone, or none, bounded", () => {
    expect(
      cityLookupInput.parse({
        label: "Portland",
        timeZone: "America/New_York",
      }),
    ).toStrictEqual({ label: "Portland", timeZone: "America/New_York" });
    expect(cityLookupInput.safeParse({ label: "Portland" }).success).toBe(true);
    expect(
      cityLookupInput.safeParse({ label: "P", timeZone: "a".repeat(65) })
        .success,
    ).toBe(false);
    expect(
      cityLookupInput.safeParse({ label: "P", timeZone: "a".repeat(64) })
        .success,
    ).toBe(true);
  });
});

describe("cityNotFound", () => {
  it("quotes what was typed, as round 26 #12 draws it", () => {
    expect(cityNotFound("Portlnd, OR")).toBe(
      `We couldn't find "Portlnd, OR". Check the spelling, or try a nearby city.`,
    );
  });
});
