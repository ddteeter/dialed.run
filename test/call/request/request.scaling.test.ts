import { beforeEach, describe, expect, it } from "vitest";

import { callRequestFor } from "../../../src/modules/call/request/build";
import { queryCounts } from "../../d1-spy";
import {
  aGarment,
  aLoggedRun,
  AN_HOUR,
  aRunner,
  NOW,
  resetTables,
  settled,
  NO_DROPS,
} from "./fixtures";

/**
 * What a request costs to read. The statements do not grow with the
 * runner's history; the rows do (design 303, Q5). And the weather
 * database is never asked: the copy in core holds each run's conditions.
 */
beforeEach(async () => {
  await resetTables();
});

const PIECES = 5;

/**
A runner with a five-piece closet, worn whole on each of so many judged runs.
*/
async function aRunnerWith(runs: number): Promise<string> {
  const userId = await aRunner({ thermalLevel: 0 });
  const pieces: { itemId: string }[] = [];
  for (let index = 0; index < PIECES; index += 1) {
    pieces.push({ itemId: await aGarment({ userId }) });
  }
  for (let index = 0; index < runs; index += 1) {
    await aLoggedRun({
      userId,
      startedAt: NOW - index * 86_400,
      kit: { verdict: 0, pieces },
    });
  }
  await settled();
  return userId;
}

async function costOf(runs: number) {
  const userId = await aRunnerWith(runs);
  let read = 0;
  const counts = await queryCounts(async () => {
    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW,
        conditions: AN_HOUR,
      },
      NO_DROPS,
    );
    read = request.history.length;
  });
  expect(read).toBe(runs);
  return counts;
}

describe("callRequestFor", () => {
  it("reads 1 and 25 judged runs in the same statements, and none from the weather database", async () => {
    // Four: the counted runs, what was worn and the runner's row, in one
    // batch; then closet's own read of the garments, and no history scan
    // (#1168). No product is linked here, so it asks for no defaults.
    const one = await costOf(1);
    await resetTables();
    const twentyFive = await costOf(25);

    expect(one.core).toBe(4);
    expect(twentyFive.core).toBe(one.core);
    expect(one.weather).toBe(0);
    expect(twentyFive.weather).toBe(0);
    expect(twentyFive.coreRowsRead).toBeGreaterThan(one.coreRowsRead);
  });
});
