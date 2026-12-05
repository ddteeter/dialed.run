import { describe, expect, it } from "vitest";

import { userProfiles } from "../../src/db/schema-core";
import { coreDb } from "../../src/env";
import { viewerClockDayLabel } from "../../src/lib/dates";
import { newUlid } from "../../src/lib/ids";
import {
  homeZoneOnly,
  inDeviceZone,
  viewerZone,
} from "../../src/modules/notifications";
import { requestDeviceZone } from "../../src/modules/notifications/device-zone";

/**
 * A viewer's clock is their home place's zone, else the zone their device
 * wrote into its cookie (#1110), else none (R-96 (3), design 173): never a
 * run's. The Desk's reads take the place alone.
 */
// 2026-01-01T00:00Z.
const START_OF_2026 = Math.floor(Date.UTC(2026, 0, 1) / 1000);

async function profileWith(timeZone?: string): Promise<string> {
  const userId = newUlid();
  // Left out, the column is NULL: the lookup has not filled it.
  await coreDb()
    .insert(userProfiles)
    .values({ userId, ...(timeZone !== undefined && { timeZone }) });
  return userId;
}

describe("viewerZone", () => {
  it("is the home place's zone", async () => {
    const userId = await profileWith("America/Chicago");
    expect(await viewerZone(coreDb(), userId)).toStrictEqual({
      homeZone: "America/Chicago",
    });
  });

  it("is owed while the lookup has not filled the zone", async () => {
    const userId = await profileWith();
    expect(await viewerZone(coreDb(), userId)).toStrictEqual({
      homeZone: undefined,
    });
  });

  it("is owed for a stored zone Intl refuses", async () => {
    const userId = await profileWith("Not/AZone");
    expect(await viewerZone(coreDb(), userId)).toStrictEqual({
      homeZone: undefined,
    });
  });

  it("reads this runner's row, never another's", async () => {
    await profileWith("Asia/Tokyo");
    const userId = await profileWith("Europe/Berlin");
    expect(await viewerZone(coreDb(), userId)).toStrictEqual({
      homeZone: "Europe/Berlin",
    });
  });

  it("is owed for a runner with no profile row yet", async () => {
    expect(await viewerZone(coreDb(), newUlid())).toStrictEqual({
      homeZone: undefined,
    });
  });
});

describe("viewerZone: the device's zone where there is no place (#1110)", () => {
  const COOKIE = "theme=dark; dialed_tz=America/Denver; d1b=x";

  it("reads the request's device zone when the place is still owed", async () => {
    const userId = await profileWith();
    expect(
      await inDeviceZone(COOKIE, () => viewerZone(coreDb(), userId)),
    ).toStrictEqual({ homeZone: "America/Denver" });
  });

  it("reads the device zone for a runner with no profile row yet", async () => {
    const userId = newUlid();
    expect(
      await inDeviceZone(COOKIE, () => viewerZone(coreDb(), userId)),
    ).toStrictEqual({ homeZone: "America/Denver" });
  });

  it("keeps the place's zone over the device's", async () => {
    const userId = await profileWith("Asia/Tokyo");
    expect(
      await inDeviceZone(COOKIE, () => viewerZone(coreDb(), userId)),
    ).toStrictEqual({ homeZone: "Asia/Tokyo" });
  });

  it("is owed in a request whose browser wrote no zone", async () => {
    const userId = await profileWith();
    expect(
      await inDeviceZone("theme=dark", () => viewerZone(coreDb(), userId)),
    ).toStrictEqual({ homeZone: undefined });
    expect(
      await inDeviceZone(new Headers().get("cookie"), () =>
        viewerZone(coreDb(), userId),
      ),
    ).toStrictEqual({ homeZone: undefined });
  });

  // The cookie is the browser's to write, so anything may arrive in it.
  const REFUSED = [
    "",
    "!!garbage;;",
    "Not/AZone",
    "America%2FChicago",
    "../../etc/passwd",
    "x".repeat(4096),
  ];

  it("falls back to UTC, never throwing, for a cookie Intl refuses", async () => {
    const userId = await profileWith();
    for (const value of REFUSED) {
      const zone = await inDeviceZone(`dialed_tz=${value}`, () =>
        viewerZone(coreDb(), userId),
      );
      expect(zone).toStrictEqual({ homeZone: undefined });
      // And a time drawn on it reads as the marked UTC fallback.
      expect(viewerClockDayLabel(START_OF_2026, zone, START_OF_2026)).toMatch(
        /UTC/u,
      );
    }
  });

  it("keeps the place's zone over a cookie Intl refuses", async () => {
    const userId = await profileWith("Asia/Tokyo");
    for (const value of REFUSED) {
      expect(
        await inDeviceZone(`dialed_tz=${value}`, () =>
          viewerZone(coreDb(), userId),
        ),
      ).toStrictEqual({ homeZone: "Asia/Tokyo" });
    }
  });

  it("is owed outside a request: a cron or a queue has no device", async () => {
    const userId = await profileWith();
    expect(requestDeviceZone()).toBeUndefined();
    expect(await viewerZone(coreDb(), userId)).toStrictEqual({
      homeZone: undefined,
    });
  });

  it("holds each request's zone apart while both are in flight", async () => {
    const userId = await profileWith();
    const [denver, tokyo] = await Promise.all([
      inDeviceZone(COOKIE, () => viewerZone(coreDb(), userId)),
      inDeviceZone("dialed_tz=Asia/Tokyo", () => viewerZone(coreDb(), userId)),
    ]);
    expect(denver).toStrictEqual({ homeZone: "America/Denver" });
    expect(tokyo).toStrictEqual({ homeZone: "Asia/Tokyo" });
  });
});

describe("homeZoneOnly: the place alone, for what the Desk sends", () => {
  it("never reads the device of whoever made the request", async () => {
    const userId = await profileWith();
    expect(
      await inDeviceZone(COOKIE_OF_AN_OPERATOR, () =>
        homeZoneOnly(coreDb(), userId),
      ),
    ).toStrictEqual({ homeZone: undefined });
  });

  it("is the place's zone where there is one", async () => {
    const userId = await profileWith("Europe/Berlin");
    expect(
      await inDeviceZone(COOKIE_OF_AN_OPERATOR, () =>
        homeZoneOnly(coreDb(), userId),
      ),
    ).toStrictEqual({ homeZone: "Europe/Berlin" });
  });
});

const COOKIE_OF_AN_OPERATOR = "dialed_tz=Pacific/Auckland";
