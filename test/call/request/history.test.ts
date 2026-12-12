import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import {
  outfitEntries,
  outfitEntryItems,
  runConditions,
} from "../../../src/db/schema-core";
import { env } from "../../../src/env";
import { newUlid } from "../../../src/lib/ids";
import { callRequestFor } from "../../../src/modules/call/request/build";
import { type DroppedRun } from "../../../src/modules/call/request/history";
import { score } from "../../../src/modules/call/scorer";
import { makeObservation } from "../../feed/helpers";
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
 * The runner's own runs as the request reads them: which runs count, what
 * each one carries, and what was worn on it. Every test reads through the
 * door, off rows whose copy in core was written by the app's two writers.
 */
beforeEach(async () => {
  await resetTables();
});

function core() {
  return drizzle(env.DIALED_CORE);
}

async function historyOf(runnerId: string) {
  await settled();
  const request = await callRequestFor(
    runnerId,
    {
      hourStart: NOW,
      conditions: AN_HOUR,
    },
    NO_DROPS,
  );
  return request.history;
}

async function runIdsOf(runnerId: string): Promise<string[]> {
  const history = await historyOf(runnerId);
  return history.map((run) => run.runId);
}

/**
A run with no weather and no kit, and its copy in core written by hand: the
runner's (a new one unless one is given) and the run's ids.
*/
async function withCopy(
  copy: Partial<typeof runConditions.$inferInsert>,
  runner?: string,
): Promise<{ userId: string; runId: string }> {
  const userId = runner ?? (await aRunner());
  const { runId } = await aLoggedRun({ userId, feelsLikeC: "none" });
  await core()
    .insert(runConditions)
    .values({
      runId,
      userId,
      feelsLikeC: 7,
      minFeelsLikeC: 7,
      maxFeelsLikeC: 7,
      ...copy,
    });
  return { userId, runId };
}

/**
The request, with no writer run first: the copy is read as it was left.
Each dropped run is kept in `dropped`, in the order it was told.
*/
async function requestFor(userId: string) {
  const dropped: DroppedRun[] = [];
  const request = await callRequestFor(
    userId,
    { hourStart: NOW, conditions: AN_HOUR },
    {
      report: (run) => {
        dropped.push(run);
      },
    },
  );
  return { request, dropped };
}

describe("a counted run", () => {
  it("carries its start, effort, judged feel, class, source, verdict and what was worn", async () => {
    const userId = await aRunner();
    const top = await aGarment({ userId });
    const { runId } = await aLoggedRun({
      userId,
      startedAt: NOW - 7200,
      effort: "workout",
      feelsLikeC: 7.4,
      precipMm: 1,
      kit: { verdict: 0, pieces: [{ itemId: top }] },
    });

    expect(await historyOf(userId)).toStrictEqual([
      {
        runId,
        startedAt: NOW - 7200,
        judgedFeelsLikeC: 7.4,
        precip: "damp",
        source: "visualcrossing",
        verdict: 0,
        effort: "workout",
        worn: [{ pieceId: top, group: "tops", flag: undefined }],
      },
    ]);
  });

  it("has no effort when the runner gave none", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, kit: { verdict: 0 } });

    const [run] = await historyOf(userId);

    expect(run).toHaveProperty("effort", undefined);
  });

  it("is judged at its coldest hour when it felt cold, and its warmest when it felt warm", async () => {
    const userId = await aRunner();
    const cold = await aLoggedRun({
      userId,
      id: "run-cold",
      durationS: 5400,
      feelsLikeC: 4,
      kit: { verdict: -1 },
    });
    const warm = await aLoggedRun({
      userId,
      id: "run-warm",
      durationS: 5400,
      feelsLikeC: 4,
      kit: { verdict: 2 },
    });
    for (const [run, laterC] of [
      [cold, -3.5],
      [warm, 12.5],
    ] as const) {
      await makeObservation({
        lat: run.lat,
        lng: run.lng,
        startedAt: run.startedAt + 3600,
        tempC: laterC,
        feelsLikeC: laterC,
      });
    }

    const history = await historyOf(userId);

    expect(
      history.map((run) => [run.runId, run.verdict, run.judgedFeelsLikeC]),
    ).toStrictEqual([
      ["run-cold", -1, -3.5],
      ["run-warm", 2, 12.5],
    ]);
  });

  it("counts whoever it was shared with: a private run is the runner's own", async () => {
    const userId = await aRunner();
    const { runId } = await aLoggedRun({
      userId,
      kit: { verdict: 1, audience: "private" },
    });

    expect(await runIdsOf(userId)).toStrictEqual([runId]);
  });
});

describe("where a run's conditions came from", () => {
  it("is the provider for a run logged by hand: how a run was logged is not its source", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, logged: "manual", kit: { verdict: 0 } });

    const [run] = await historyOf(userId);

    expect(run?.source).toBe("visualcrossing");
  });

  it("counts a run whose weather the runner typed, and says so (#1103 Q3)", async () => {
    const userId = await aRunner();
    const { runId } = await aLoggedRun({
      userId,
      logged: "file",
      feelsLikeC: "none",
      kit: { verdict: -2 },
    });
    await makeManualBand(runId, 11, "rain");

    expect(await historyOf(userId)).toMatchObject([
      { runId, source: "manual", judgedFeelsLikeC: 11, verdict: -2 },
    ]);
  });
});

describe("a run that does not count", () => {
  it("is one with no verdict yet", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, kit: {} });

    expect(await historyOf(userId)).toStrictEqual([]);
  });

  it("is one with no kit at all", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId });

    expect(await historyOf(userId)).toStrictEqual([]);
  });

  it("is one whose weather has not settled", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, feelsLikeC: "none", kit: { verdict: 0 } });

    expect(await historyOf(userId)).toStrictEqual([]);
  });

  it("is another runner's", async () => {
    const mine = await aRunner();
    const theirs = await aRunner();
    const theirTop = await aGarment({ userId: theirs });
    const myTop = await aGarment({ userId: mine });
    await aLoggedRun({
      userId: theirs,
      kit: { verdict: 0, pieces: [{ itemId: theirTop }] },
    });
    const { runId } = await aLoggedRun({
      userId: mine,
      kit: { verdict: 0, pieces: [{ itemId: myTop }] },
    });

    expect(await historyOf(mine)).toMatchObject([
      { runId, worn: [{ pieceId: myTop }] },
    ]);
  });
});

describe("the order runs come in", () => {
  it("is newest first, whatever their ids", async () => {
    const userId = await aRunner();
    // By id these read b, a, c; by insertion b, a, c; by start a, c, b.
    await aLoggedRun({
      userId,
      id: "run-b",
      startedAt: NOW - 30_000,
      kit: { verdict: 0 },
    });
    await aLoggedRun({
      userId,
      id: "run-a",
      startedAt: NOW - 10_000,
      kit: { verdict: 0 },
    });
    await aLoggedRun({
      userId,
      id: "run-c",
      startedAt: NOW - 20_000,
      kit: { verdict: 0 },
    });

    expect(await runIdsOf(userId)).toStrictEqual(["run-a", "run-c", "run-b"]);
  });

  it("breaks a tie on the start by run id, not by which was saved first", async () => {
    const userId = await aRunner();
    await aLoggedRun({ userId, id: "tie-2", kit: { verdict: 0 } });
    await aLoggedRun({ userId, id: "tie-1", kit: { verdict: 0 } });

    expect(await runIdsOf(userId)).toStrictEqual(["tie-1", "tie-2"]);
  });
});

describe("what was worn", () => {
  it("is each run's own kit", async () => {
    const userId = await aRunner();
    const tee = await aGarment({ userId, id: "tee" });
    const tights = await aGarment({ userId, id: "tights", category: "bottom" });
    await aLoggedRun({
      userId,
      id: "run-1",
      startedAt: NOW - 100,
      kit: { verdict: 0, pieces: [{ itemId: tee }] },
    });
    await aLoggedRun({
      userId,
      id: "run-2",
      startedAt: NOW - 200,
      kit: { verdict: 1, pieces: [{ itemId: tights }, { itemId: tee }] },
    });

    const history = await historyOf(userId);

    expect(
      history.map((run) => [run.runId, run.worn.map((piece) => piece.pieceId)]),
    ).toStrictEqual([
      ["run-1", ["tee"]],
      ["run-2", ["tee", "tights"]],
    ]);
  });

  it("names a piece by its garment's id, in id order, with the group its category and layer give", async () => {
    const userId = await aRunner();
    // Put in the kit against their id order.
    const pieces = [
      await aGarment({ userId, id: "p4-shell", layer: "outer" }),
      await aGarment({ userId, id: "p3-gloves", category: "gloves" }),
      await aGarment({ userId, id: "p2-shorts", category: "bottom" }),
      await aGarment({ userId, id: "p1-tee", layer: "base" }),
    ];
    await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: pieces.map((itemId) => ({ itemId })) },
    });

    const [run] = await historyOf(userId);

    expect(run?.worn).toStrictEqual([
      { pieceId: "p1-tee", group: "tops", flag: undefined },
      { pieceId: "p2-shorts", group: "bottoms", flag: undefined },
      { pieceId: "p3-gloves", group: "hands_head", flag: undefined },
      { pieceId: "p4-shell", group: "outer", flag: undefined },
    ]);
  });

  it("keeps two pieces of one group apart", async () => {
    const userId = await aRunner();
    const base = await aGarment({ userId, id: "base", layer: "base" });
    const mid = await aGarment({ userId, id: "mid", layer: "mid" });
    await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: [{ itemId: base }, { itemId: mid }] },
    });

    const [run] = await historyOf(userId);

    expect(run?.worn).toStrictEqual([
      { pieceId: "base", group: "tops", flag: undefined },
      { pieceId: "mid", group: "tops", flag: undefined },
    ]);
  });

  it("carries the runner's flag on a piece, of either kind", async () => {
    const userId = await aRunner();
    const vest = await aGarment({ userId, id: "vest", layer: "outer" });
    const tee = await aGarment({ userId, id: "tee" });
    const shorts = await aGarment({ userId, id: "shorts", category: "bottom" });
    await aLoggedRun({
      userId,
      kit: {
        verdict: 1,
        pieces: [
          { itemId: vest, flag: "too_much" },
          { itemId: tee },
          { itemId: shorts, flag: "not_enough" },
        ],
      },
    });

    const [run] = await historyOf(userId);

    expect(run?.worn.map((piece) => [piece.pieceId, piece.flag])).toStrictEqual(
      [
        ["shorts", "not_enough"],
        ["tee", undefined],
        ["vest", "too_much"],
      ],
    );
  });

  it("keeps a retired piece: retiring it did not unwear it", async () => {
    const userId = await aRunner();
    const old = await aGarment({ userId, id: "old-tee", retired: true });
    await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: [{ itemId: old }] },
    });

    const [run] = await historyOf(userId);

    expect(run?.worn).toStrictEqual([
      { pieceId: "old-tee", group: "tops", flag: undefined },
    ]);
  });

  it("is nothing for a judged run with an empty kit, which still counts", async () => {
    const userId = await aRunner();
    const { runId } = await aLoggedRun({ userId, kit: { verdict: -1 } });

    expect(await historyOf(userId)).toMatchObject([{ runId, worn: [] }]);
  });

  it("leaves out a kit row whose garment is gone, and keeps the run", async () => {
    const userId = await aRunner();
    const tee = await aGarment({ userId, id: "tee" });
    const { runId } = await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: [{ itemId: tee }] },
    });
    const [entry] = await core().select().from(outfitEntries);
    await core()
      .insert(outfitEntryItems)
      .values({ entryId: entry?.id ?? "", itemId: "a-garment-since-deleted" });

    expect(await historyOf(userId)).toMatchObject([
      { runId, worn: [{ pieceId: "tee" }] },
    ]);
  });
});

describe("a copy the app's writers never wrote", () => {
  it("is read when it is whole", async () => {
    const { userId } = await withCopy({
      precipClass: "wet",
      source: "visualcrossing",
      verdict: 2,
    });

    const { request, dropped } = await requestFor(userId);

    expect(request.history).toMatchObject([
      { precip: "wet", verdict: 2, judgedFeelsLikeC: 7 },
    ]);
    expect(dropped).toStrictEqual([]);
  });

  it.each([150, -150])(
    "is read with the judged feel at a temperature's edge: %d",
    async (judgedFeelsLikeC) => {
      const { userId } = await withCopy({
        precipClass: "dry",
        source: "visualcrossing",
        verdict: 0,
        feelsLikeC: judgedFeelsLikeC,
        minFeelsLikeC: judgedFeelsLikeC,
        maxFeelsLikeC: judgedFeelsLikeC,
      });

      const { request, dropped } = await requestFor(userId);

      expect(request.history).toMatchObject([{ judgedFeelsLikeC }]);
      expect(dropped).toStrictEqual([]);
    },
  );

  it.each([150.5, -150.5])(
    "is left out with a judged feel that is no temperature: %d",
    async (judgedFeelsLikeC) => {
      const { userId, runId } = await withCopy({
        precipClass: "dry",
        source: "visualcrossing",
        verdict: 0,
        feelsLikeC: judgedFeelsLikeC,
        minFeelsLikeC: judgedFeelsLikeC,
        maxFeelsLikeC: judgedFeelsLikeC,
      });

      const { request, dropped } = await requestFor(userId);

      expect(request.history).toStrictEqual([]);
      expect(dropped).toStrictEqual([{ runId, fields: ["judgedFeelsLikeC"] }]);
    },
  );

  it("is left out with a verdict off the scale, and reported by its id and field", async () => {
    const { userId, runId } = await withCopy({
      precipClass: "dry",
      source: "visualcrossing",
      verdict: 3,
    });

    const { request, dropped } = await requestFor(userId);

    expect(request.history).toStrictEqual([]);
    expect(dropped).toStrictEqual([{ runId, fields: ["verdict"] }]);
  });

  it("is left out with half its weather", async () => {
    const { userId, runId } = await withCopy({
      source: "visualcrossing",
      verdict: 0,
    });

    const { request, dropped } = await requestFor(userId);

    expect(request.history).toStrictEqual([]);
    expect(dropped).toStrictEqual([{ runId, fields: ["precip"] }]);
  });

  it("is left out with no source, naming every field that failed", async () => {
    const { userId, runId } = await withCopy({ verdict: 0 });

    const { request, dropped } = await requestFor(userId);

    expect(request.history).toStrictEqual([]);
    expect(dropped).toStrictEqual([{ runId, fields: ["precip", "source"] }]);
  });

  it("costs the Call that one run: the rest are the history, and are counted", async () => {
    const userId = await aRunner();
    const { runId: kept } = await aLoggedRun({
      userId,
      startedAt: NOW - 7200,
      kit: { verdict: 0 },
    });
    await settled();
    const { runId: broken } = await withCopy(
      { precipClass: "dry", source: "visualcrossing", verdict: 3 },
      userId,
    );

    const { request, dropped } = await requestFor(userId);

    expect(request.history.map((run) => run.runId)).toStrictEqual([kept]);
    expect(score(request).verdictsSoFar).toBe(1);
    expect(dropped).toStrictEqual([{ runId: broken, fields: ["verdict"] }]);
  });
});

describe("a run's id in the copy", () => {
  it("is the run's, never its kit's", async () => {
    const userId = await aRunner();
    const runId = newUlid();
    await aLoggedRun({ userId, id: runId, kit: { verdict: 0 } });

    const [run] = await historyOf(userId);
    const [entry] = await core().select().from(outfitEntries);

    expect(run?.runId).toBe(runId);
    expect(entry?.id).not.toBe(runId);
  });
});
