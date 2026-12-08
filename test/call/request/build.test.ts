import { beforeEach, describe, expect, it } from "vitest";

import { callRequestFor } from "../../../src/modules/call/request/build";
import { NO_COHORT } from "../../../src/modules/call/request/cohort";
import { score } from "../../../src/modules/call/scorer";
import { coverageLadder } from "../../../src/modules/feed/consensus";
import {
  aGarment,
  aLoggedRun,
  AN_HOUR,
  aRunner,
  makeManualBand,
  NOW,
  resetTables,
  settled,
  NO_DROPS,
} from "./fixtures";

/**
 * The whole request, as the door builds it: what is asked passed through,
 * and the runner, the history, the closet and the cohort each from its
 * own read.
 */
beforeEach(async () => {
  await resetTables();
});

/**
The ladder's own total: every verdict in every band it shows (`ladderFrom`).
*/
async function ladderTotal(userId: string): Promise<number> {
  const bands = await coverageLadder(userId, "f");
  return bands.reduce(
    (total, band) => total + band.cold + band.dialed + band.warm,
    0,
  );
}

describe("callRequestFor", () => {
  it("builds the request the scorer takes, from the app's own rows", async () => {
    const userId = await aRunner({ thermalLevel: -1 });
    const tee = await aGarment({ userId, id: "tee" });
    const { runId } = await aLoggedRun({
      userId,
      startedAt: NOW - 86_400,
      effort: "easy",
      feelsLikeC: 12,
      kit: { verdict: 1, pieces: [{ itemId: tee, flag: "too_much" }] },
    });
    await settled();
    const conditions = {
      kind: "forecast",
      tempC: 13,
      feelsLikeC: 11.5,
      precipMm: 3,
      windKph: 18,
    } as const;

    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW + 3600,
        effort: "race",
        conditions,
      },
      NO_DROPS,
    );

    expect(request).toStrictEqual({
      hourStart: NOW + 3600,
      effort: "race",
      conditions,
      runner: { thermalLevel: -1 },
      history: [
        {
          runId,
          startedAt: NOW - 86_400,
          judgedFeelsLikeC: 12,
          precip: "dry",
          source: "visualcrossing",
          verdict: 1,
          effort: "easy",
          worn: [{ pieceId: "tee", group: "tops", flag: "too_much" }],
        },
      ],
      closet: [{ pieceId: "tee", group: "tops", estimate: undefined }],
      cohort: [],
    });
  });

  it("passes on an ask with no effort and no forecast as it came", async () => {
    const userId = await aRunner();

    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW,
        conditions: { kind: "none" },
      },
      NO_DROPS,
    );

    expect(request).toStrictEqual({
      hourStart: NOW,
      effort: undefined,
      conditions: { kind: "none" },
      runner: { thermalLevel: undefined },
      history: [],
      closet: [],
      cohort: [],
    });
  });
});

describe("the cohort", () => {
  it("is no cells at all, until the cells table and its rollup exist (design 194)", () => {
    expect(NO_COHORT).toStrictEqual([]);
  });

  it("is empty on a request built for a runner with runs and a closet", async () => {
    const userId = await aRunner({ thermalLevel: 0, lat: 44.98, lng: -93.27 });
    const tee = await aGarment({ userId });
    await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: [{ itemId: tee }] },
    });
    await settled();

    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW,
        conditions: AN_HOUR,
      },
      NO_DROPS,
    );

    expect(request.history).toHaveLength(1);
    expect(request.cohort).toStrictEqual([]);
  });
});

describe("the count the 15-verdict threshold reads", () => {
  it("is the same for the ladder and for the Call, over settled runs", async () => {
    const userId = await aRunner();
    const other = await aRunner();
    // Counted by both: a verdict of each kind on the provider's weather,
    // and one on weather the runner typed.
    await aLoggedRun({ userId, feelsLikeC: 2, kit: { verdict: -2 } });
    await aLoggedRun({ userId, feelsLikeC: 9, kit: { verdict: 0 } });
    await aLoggedRun({ userId, feelsLikeC: 21, kit: { verdict: 1 } });
    await aLoggedRun({
      userId,
      feelsLikeC: 14,
      kit: { verdict: 0, audience: "private" },
    });
    const typed = await aLoggedRun({
      userId,
      feelsLikeC: "none",
      kit: { verdict: 0 },
    });
    await makeManualBand(typed.runId, 16);
    // Counted by neither: no verdict, no weather, no kit, another runner's.
    await aLoggedRun({ userId, kit: {} });
    await aLoggedRun({ userId, feelsLikeC: "none", kit: { verdict: 0 } });
    await aLoggedRun({ userId });
    await aLoggedRun({ userId: other, kit: { verdict: 0 } });
    await settled();

    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW,
        conditions: AN_HOUR,
      },
      NO_DROPS,
    );

    expect(request.history).toHaveLength(5);
    expect(await ladderTotal(userId)).toBe(5);
    expect(score(request).verdictsSoFar).toBe(5);
  });

  it("is the same right after a run, before its weather settles, and after (#1164)", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, feelsLikeC: 9, kit: { verdict: 0 } });
    await settled();
    // A run just judged: its first hour is in the weather cache, and its
    // copy in core is not written until every hour has settled (D-156).
    await aLoggedRun({ userId, feelsLikeC: 3, kit: { verdict: -1 } });

    const asked = { hourStart: NOW, conditions: AN_HOUR };
    const before = await callRequestFor(userId, asked, NO_DROPS);

    expect(before.history).toHaveLength(1);
    expect(await ladderTotal(userId)).toBe(1);
    expect(score(before).verdictsSoFar).toBe(1);

    await settled();
    const after = await callRequestFor(userId, asked, NO_DROPS);

    expect(after.history).toHaveLength(2);
    expect(await ladderTotal(userId)).toBe(2);
    expect(score(after).verdictsSoFar).toBe(2);
  });
});
