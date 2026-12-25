import { describe, expect, it } from "vitest";

import type { ApiTokenView } from "../../src/modules/auth/api-tokens/view";
import {
  expiryWords,
  hasExpired,
  liveTokenCount,
  rowFacts,
  shownOnceFacts,
  tokenDay,
} from "../../src/modules/auth/api-tokens/components/token-words";

/**
 * What Settings › API tokens says about a token (Round 30 #6b, #6d;
 * Round 70 #411.4, .5, .12), on the runner's clock.
 */
const ZONE = "America/Chicago";

function at(iso: string): number {
  return Date.parse(iso) / 1000;
}

/**
Noon in Chicago, Wednesday Dec 9, 2026.
*/
const NOW = at("2026-12-09T18:00:00Z");

function token(over: Partial<ApiTokenView> = {}): ApiTokenView {
  return {
    id: "01TOKEN",
    name: "biglongrun build",
    scope: "shared_and_public",
    createdAt: at("2026-09-12T15:00:00Z"),
    ...over,
  };
}

describe("tokenDay", () => {
  it("says a day this year without its year, on the runner's clock", () => {
    expect(tokenDay(at("2026-09-12T15:00:00Z"), ZONE, NOW)).toBe("Sep 12");
    // 03:00 UTC on Oct 3 is still Oct 2 in Chicago.
    expect(tokenDay(at("2026-10-03T03:00:00Z"), ZONE, NOW)).toBe("Oct 2");
  });

  it("adds the year for a day in another year, the zone's year deciding", () => {
    expect(tokenDay(at("2028-03-01T18:00:00Z"), ZONE, NOW)).toBe("Mar 1, 2028");
    expect(tokenDay(at("2025-11-01T18:00:00Z"), ZONE, NOW)).toBe("Nov 1, 2025");
    // 04:00 UTC on Jan 1, 2027 is New Year's Eve in Chicago: this year.
    expect(tokenDay(at("2027-01-01T04:00:00Z"), ZONE, NOW)).toBe("Dec 31");
    // And on Jan 1 there, it is next year's.
    expect(tokenDay(at("2027-01-01T07:00:00Z"), ZONE, NOW)).toBe("Jan 1, 2027");
  });
});

describe("hasExpired and liveTokenCount", () => {
  it("counts a token live until the instant it stops, and one with no expiry always", () => {
    const stopsAt = NOW + 60;
    expect(hasExpired(token(), NOW)).toBe(false);
    expect(hasExpired(token({ expiresAt: stopsAt }), NOW)).toBe(false);
    expect(hasExpired(token({ expiresAt: stopsAt }), stopsAt - 1)).toBe(false);
    expect(hasExpired(token({ expiresAt: stopsAt }), stopsAt)).toBe(true);
    expect(hasExpired(token({ expiresAt: stopsAt }), stopsAt + 1)).toBe(true);
    expect(
      liveTokenCount(
        [
          token(),
          token({ expiresAt: NOW + 1 }),
          token({ expiresAt: NOW }),
          token({ expiresAt: NOW - 86_400 }),
        ],
        NOW,
      ),
    ).toBe(2);
    // More live than expired, so counting the expired ones would show.
    expect(
      liveTokenCount(
        [token(), token({ expiresAt: NOW + 1 }), token({ expiresAt: NOW })],
        NOW,
      ),
    ).toBe(2);
    expect(liveTokenCount([], NOW)).toBe(0);
  });
});

describe("expiryWords", () => {
  it("names the last day a token works, the day before the instant it stops", () => {
    // Stops at the start of Mar 2 in Chicago: works through Mar 1.
    const marchSecond = at("2027-03-02T06:00:00Z");
    expect(expiryWords(token({ expiresAt: marchSecond }), ZONE, NOW)).toBe(
      "Expires Mar 1, 2027",
    );
    const december = at("2026-12-20T06:00:00Z");
    expect(expiryWords(token({ expiresAt: december }), ZONE, NOW)).toBe(
      "Expires Dec 19",
    );
    // Once that instant has passed, it says when it ended.
    const november = at("2026-11-02T05:00:00Z");
    expect(expiryWords(token({ expiresAt: november }), ZONE, NOW)).toBe(
      "Expired Nov 1",
    );
    expect(expiryWords(token(), ZONE, NOW)).toBeUndefined();
  });
});

describe("rowFacts", () => {
  it("says when it was made and last used, or never, and its expiry apart", () => {
    expect(rowFacts(token(), ZONE, NOW)).toStrictEqual({
      made: ["Created Sep 12", "Used never"],
    });
    const used = token({
      lastUsedAt: at("2026-10-02T18:00:00Z"),
      expiresAt: at("2027-03-02T06:00:00Z"),
    });
    expect(rowFacts(used, ZONE, NOW)).toStrictEqual({
      made: ["Created Sep 12", "Used Oct 2"],
      expiry: "Expires Mar 1, 2027",
    });
  });
});

describe("shownOnceFacts", () => {
  it("is the name, what it reads, and an expiry only when it has one", () => {
    expect(shownOnceFacts(token(), ZONE, NOW)).toStrictEqual([
      "biglongrun build",
      "SHARED ONLY",
    ]);
    const everything = token({
      scope: "everything",
      expiresAt: at("2026-12-20T06:00:00Z"),
    });
    expect(shownOnceFacts(everything, ZONE, NOW)).toStrictEqual([
      "biglongrun build",
      "EVERYTHING",
      "Expires Dec 19",
    ]);
  });
});
