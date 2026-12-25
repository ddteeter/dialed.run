import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ZONE_COOKIE } from "../../../src/lib/zone-cookie";
import { callTabNow } from "../../../src/modules/call/ops";
import { inDeviceZone } from "../../../src/modules/notifications";
import {
  mockVisualCrossing,
  pinNow,
} from "../../weather/fixtures/visual-crossing-observation";
import {
  aLoggedRun,
  aRunner,
  NOW,
  resetTables,
  settled,
} from "../request/fixtures";

/**
 * What the Call tab gets from a request (design 378): the clock and the
 * runner's own forecast. What it makes of them is `../tab/tab.test.ts`'s.
 */
const DAY = 86_400;

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("is the Call for the hour ahead of now, with the provider's forecast for it", async () => {
  const userId = await aRunner({ lat: 44.98, lng: -93.27 });
  for (let day = 1; day <= 15; day += 1) {
    await aLoggedRun({
      userId,
      startedAt: NOW - day * DAY,
      kit: { verdict: 0 },
    });
  }
  await settled();
  pinNow(NOW);
  const provider = mockVisualCrossing();

  const tab = await callTabNow(userId, {});

  expect(tab).toMatchObject({ state: "call", day: "tomorrow", at: "15:30" });
  expect(tab.state === "call" && tab.reading).toBeDefined();
  expect(provider).toHaveBeenCalledTimes(1);
});

it("reads the hour on the asking device's clock for a runner with no saved place's zone (#2283)", async () => {
  const userId = await aRunner({ lat: 44.98, lng: -93.27 });
  for (let day = 1; day <= 15; day += 1) {
    await aLoggedRun({
      userId,
      startedAt: NOW - day * DAY,
      kit: { verdict: 0 },
    });
  }
  await settled();
  pinNow(NOW);
  mockVisualCrossing();

  const tab = await inDeviceZone(`${ZONE_COOKIE}=America/Denver`, () =>
    callTabNow(userId, {}),
  );

  // 15:33 UTC is 09:33 in Denver (MDT).
  expect(tab).toMatchObject({ state: "call", at: "09:30", isUtc: false });
});
