import { beforeEach, describe, expect, it } from "vitest";

import { callRequestFor } from "../../../src/modules/call/request/build";
import {
  AN_HOUR,
  aRunner,
  aStranger,
  NO_DROPS,
  NOW,
  resetTables,
} from "./fixtures";

/**
What the request says of the runner: the thermal level, and no climate zone.
*/
beforeEach(async () => {
  await resetTables();
});

async function runnerOf(runnerId: string) {
  const request = await callRequestFor(
    runnerId,
    {
      hourStart: NOW,
      conditions: AN_HOUR,
    },
    NO_DROPS,
  );
  return request.runner;
}

describe("the request's runner", () => {
  it.each([2, -2, 0])(
    "carries the thermal level they calibrated: %d",
    async (thermalLevel) => {
      const userId = await aRunner({ thermalLevel });

      expect(await runnerOf(userId)).toStrictEqual({ thermalLevel });
    },
  );

  it("has no thermal level before they calibrate", async () => {
    const userId = await aRunner();

    expect(await runnerOf(userId)).toStrictEqual({ thermalLevel: undefined });
  });

  it("has no thermal level with no profile row at all", async () => {
    expect(await runnerOf(aStranger())).toStrictEqual({
      thermalLevel: undefined,
    });
  });

  it("is read from their own row, not another runner's", async () => {
    await aRunner({ thermalLevel: 2 });
    const userId = await aRunner({ thermalLevel: -1 });
    await aRunner({ thermalLevel: 1 });

    expect(await runnerOf(userId)).toStrictEqual({ thermalLevel: -1 });
  });

  it("carries no climate zone: nothing assigns one yet (design 303, Q3)", async () => {
    const userId = await aRunner({ thermalLevel: 1, lat: 44.98, lng: -93.27 });

    expect(await runnerOf(userId)).not.toHaveProperty("climateZone");
  });
});
