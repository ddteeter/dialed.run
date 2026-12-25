import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { callTabNow } from "../../../src/modules/call/ops";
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

  const tab = await callTabNow(userId, {}, undefined);

  expect(tab).toMatchObject({ state: "call", day: "tomorrow", at: "15:30" });
  expect(tab.state === "call" && tab.reading).toBeDefined();
  expect(provider).toHaveBeenCalledTimes(1);
});
