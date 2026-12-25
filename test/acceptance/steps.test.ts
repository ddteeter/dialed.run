import { describe, expect, it, vi } from "vitest";

import {
  accepted,
  judgedAt,
  judgedRuns,
  pieceIn,
  ranIn,
  refused,
  RefusedError,
  runnersWhoJudged,
  type Runner,
  topsJudged,
  trainersWornOnce,
  type WorldPort,
} from "../../acceptance/dsl";

const RUN = { distanceKm: 10, minutes: 55, startedAt: "2026-11-01T07:00:00Z" };

/**
A runner whose every port is a mock, answering what each test sets.
*/
function fakeRunner() {
  const addPiece = vi.fn<Runner["closet"]["addPiece"]>();
  const logRun = vi.fn<Runner["runs"]["logRun"]>();
  const wear = vi.fn<Runner["runs"]["wear"]>();
  const giveVerdict = vi.fn<Runner["runs"]["giveVerdict"]>();
  const runner: Runner = {
    handle: "sam",
    session: { signIn: vi.fn(), signOut: vi.fn(), signedInAs: vi.fn() },
    launch: { open: vi.fn() },
    closet: {
      addPiece,
      retirePiece: vi.fn(),
      pieces: vi.fn(),
      openPiece: vi.fn(),
      pasteLink: vi.fn(),
      linkRead: vi.fn(),
      bandsWorn: vi.fn(),
    },
    runs: {
      sendWorkout: vi.fn(),
      openRun: vi.fn(),
      picker: vi.fn(),
      suggested: vi.fn(),
      openKit: vi.fn(),
      logRun,
      wear,
      giveVerdict,
      history: vi.fn(),
    },
    record: { inBand: vi.fn(), ofKit: vi.fn(), wearOf: vi.fn() },
    feed: { follow: vi.fn(), following: vi.fn() },
    call: { forHour: vi.fn(), verdictsToGo: vi.fn() },
  };
  return { runner, addPiece, logRun, wear, giveVerdict };
}

describe("pieceIn()", () => {
  it("adds the piece and answers its id", async () => {
    const { runner, addPiece } = fakeRunner();
    addPiece.mockResolvedValue(accepted({ pieceId: "piece-1" }));

    expect(await pieceIn(runner, "Daily trainers", "shoes")).toBe("piece-1");
    expect(addPiece).toHaveBeenCalledWith({
      name: "Daily trainers",
      category: "shoes",
    });
  });

  it("fails where the closet refuses the piece", async () => {
    const { runner, addPiece } = fakeRunner();
    addPiece.mockResolvedValue(refused("invalid", "name"));

    await expect(pieceIn(runner, "", "top")).rejects.toThrow(
      new RefusedError(refused("invalid", "name")),
    );
  });
});

describe("ranIn()", () => {
  it("logs the run, wears the kit on it, and answers both ids", async () => {
    const { runner, logRun, wear } = fakeRunner();
    logRun.mockResolvedValue(accepted({ runId: "run-1" }));
    wear.mockResolvedValue(accepted({ kitId: "kit-1" }));

    expect(await ranIn(runner, ["piece-1", "piece-2"], RUN)).toStrictEqual({
      runId: "run-1",
      kitId: "kit-1",
    });
    expect(logRun).toHaveBeenCalledWith(RUN);
    expect(wear).toHaveBeenCalledWith("run-1", ["piece-1", "piece-2"]);
  });

  it("wears nothing when the run is refused", async () => {
    const { runner, logRun, wear } = fakeRunner();
    logRun.mockResolvedValue(refused("invalid", "distanceKm"));

    await expect(ranIn(runner, ["piece-1"], RUN)).rejects.toThrow(
      "refused: invalid at distanceKm",
    );
    expect(wear).not.toHaveBeenCalled();
  });

  it("fails where the kit is refused", async () => {
    const { runner, logRun, wear } = fakeRunner();
    logRun.mockResolvedValue(accepted({ runId: "run-1" }));
    wear.mockResolvedValue(refused("not-found"));

    await expect(ranIn(runner, ["piece-9"], RUN)).rejects.toThrow(
      "refused: not-found",
    );
  });
});

/**
A fake runner whose every write goes through, numbering its runs and kits.
*/
function willingRunner(handle = "sam") {
  const fake = fakeRunner();
  let made = 0;
  fake.addPiece.mockResolvedValue(accepted({ pieceId: `${handle}-piece` }));
  fake.logRun.mockImplementation(() => {
    made += 1;
    return Promise.resolve(
      accepted({ runId: `${handle}-run-${String(made)}` }),
    );
  });
  fake.wear.mockImplementation((runId) =>
    Promise.resolve(accepted({ kitId: runId.replace("run", "kit") })),
  );
  fake.giveVerdict.mockResolvedValue(accepted(undefined));
  return fake;
}

describe("judgedRuns()", () => {
  it("runs on consecutive mornings, each kit judged privately", async () => {
    const { runner, logRun, wear, giveVerdict } = willingRunner();
    const flags = [{ pieceId: "piece-1", flag: "too_much" as const }];

    await judgedRuns(
      runner,
      3,
      { pieceIds: ["piece-1"], verdict: 1, flags },
      "2026-10-30",
    );

    expect(logRun.mock.calls).toStrictEqual([
      [{ distanceKm: 8, minutes: 45, startedAt: "2026-10-30T07:00:00.000Z" }],
      [{ distanceKm: 8, minutes: 45, startedAt: "2026-10-31T07:00:00.000Z" }],
      [{ distanceKm: 8, minutes: 45, startedAt: "2026-11-01T07:00:00.000Z" }],
    ]);
    expect(wear).toHaveBeenNthCalledWith(3, "sam-run-3", ["piece-1"]);
    expect(giveVerdict.mock.calls).toStrictEqual([
      ["sam-kit-1", 1, "private", flags],
      ["sam-kit-2", 1, "private", flags],
      ["sam-kit-3", 1, "private", flags],
    ]);
  });

  it("flags nothing unless asked", async () => {
    const { runner, giveVerdict } = willingRunner();

    await judgedRuns(runner, 1, { pieceIds: [], verdict: -2 }, "2026-10-30");

    expect(giveVerdict.mock.calls).toStrictEqual([
      ["sam-kit-1", -2, "private", []],
    ]);
  });

  it("fails where a verdict is refused", async () => {
    const { runner, giveVerdict } = willingRunner();
    giveVerdict.mockResolvedValue(refused("invalid", "verdict"));

    await expect(
      judgedRuns(runner, 2, { pieceIds: [], verdict: 0 }, "2026-10-30"),
    ).rejects.toThrow("refused: invalid at verdict");
    expect(giveVerdict).toHaveBeenCalledTimes(1);
  });

  it("runs nothing for none", async () => {
    const { runner, logRun } = willingRunner();

    await judgedRuns(runner, 0, { pieceIds: [], verdict: 0 }, "2026-10-30");

    expect(logRun).not.toHaveBeenCalled();
  });
});

describe("trainersWornOnce()", () => {
  it("is trainers with one 10 km run, judged dialed and privately", async () => {
    const { runner, addPiece, logRun, wear, giveVerdict } = willingRunner();

    expect(await trainersWornOnce(runner)).toBe("sam-piece");

    expect(addPiece.mock.calls).toStrictEqual([
      [{ name: "Daily trainers", category: "shoes" }],
    ]);
    expect(logRun.mock.calls).toStrictEqual([[RUN]]);
    expect(wear.mock.calls).toStrictEqual([["sam-run-1", ["sam-piece"]]]);
    expect(giveVerdict.mock.calls).toStrictEqual([["sam-kit-1", 0, "private"]]);
  });

  it("fails where the verdict is refused", async () => {
    const { runner, giveVerdict } = willingRunner();
    giveVerdict.mockResolvedValue(refused("invalid", "verdict"));

    await expect(trainersWornOnce(runner)).rejects.toThrow(
      "refused: invalid at verdict",
    );
  });
});

describe("topsJudged()", () => {
  it("adds each top, then judges it at its own feel, flagged where asked", async () => {
    const { runner, addPiece, wear, giveVerdict } = willingRunner();
    addPiece
      .mockResolvedValueOnce(accepted({ pieceId: "top-1" }))
      .mockResolvedValueOnce(accepted({ pieceId: "top-2" }));
    const weatherHolds = vi.fn<WorldPort["weatherHolds"]>();
    const once = { count: 1, from: "2026-11-01" };

    const tops = await topsJudged(
      { weatherHolds, nightPasses: vi.fn() },
      runner,
      {
        warm: { ...once, feelsLikeC: 18, verdict: 1, flag: "too_much" },
        light: { ...once, feelsLikeC: 12, verdict: 0 },
      },
    );

    expect(tops).toStrictEqual({ warm: "top-1", light: "top-2" });
    expect(addPiece.mock.calls).toStrictEqual([
      [{ name: "Long sleeve", category: "top" }],
      [{ name: "Race singlet", category: "top" }],
    ]);
    expect(weatherHolds.mock.calls).toStrictEqual([
      [{ feelsLikeC: 18, precip: "dry" }],
      [{ feelsLikeC: 12, precip: "dry" }],
    ]);
    expect(wear.mock.calls.map(([, pieceIds]) => pieceIds)).toStrictEqual([
      ["top-1"],
      ["top-2"],
    ]);
    expect(giveVerdict.mock.calls).toStrictEqual([
      ["sam-kit-1", 1, "private", [{ pieceId: "top-1", flag: "too_much" }]],
      ["sam-kit-2", 0, "private", []],
    ]);
  });
});

describe("judgedAt()", () => {
  it("holds the weather, then judges that many runs from the day", async () => {
    const { runner, logRun, giveVerdict } = willingRunner();
    const weatherHolds = vi.fn<WorldPort["weatherHolds"]>();
    const flags = [{ pieceId: "piece-1", flag: "too_much" as const }];

    await judgedAt({ weatherHolds, nightPasses: vi.fn() }, runner, {
      feelsLikeC: 12,
      count: 2,
      from: "2026-10-30",
      pieceIds: ["piece-1"],
      verdict: 1,
      flags,
    });

    expect(weatherHolds.mock.calls).toStrictEqual([
      [{ feelsLikeC: 12, precip: "dry" }],
    ]);
    expect(weatherHolds).toHaveBeenCalledBefore(logRun);
    expect(logRun.mock.calls.map(([{ startedAt }]) => startedAt)).toStrictEqual(
      ["2026-10-30T07:00:00.000Z", "2026-10-31T07:00:00.000Z"],
    );
    expect(giveVerdict.mock.calls).toStrictEqual([
      ["sam-kit-1", 1, "private", flags],
      ["sam-kit-2", 1, "private", flags],
    ]);
  });
});

describe("runnersWhoJudged()", () => {
  it("is that many new runners, each with one piece judged once on the day", async () => {
    const runners = ["ana", "ben"].map((handle) => willingRunner(handle));
    const newRunner = vi.fn<() => Promise<Runner>>();
    for (const { runner } of runners) newRunner.mockResolvedValueOnce(runner);

    await runnersWhoJudged(newRunner, 2, {
      category: "shoes",
      verdict: -1,
      day: "2026-11-10",
    });

    expect(newRunner).toHaveBeenCalledTimes(2);
    expect(runners.map(({ addPiece }) => addPiece.mock.calls)).toStrictEqual([
      [[{ name: "Their piece", category: "shoes" }]],
      [[{ name: "Their piece", category: "shoes" }]],
    ]);
    expect(runners.map(({ logRun }) => logRun.mock.calls)).toStrictEqual([
      [[{ distanceKm: 8, minutes: 45, startedAt: "2026-11-10T07:00:00.000Z" }]],
      [[{ distanceKm: 8, minutes: 45, startedAt: "2026-11-10T07:00:00.000Z" }]],
    ]);
    expect(runners.map(({ wear }) => wear.mock.calls)).toStrictEqual([
      [["ana-run-1", ["ana-piece"]]],
      [["ben-run-1", ["ben-piece"]]],
    ]);
    expect(
      runners.map(({ giveVerdict }) => giveVerdict.mock.calls),
    ).toStrictEqual([
      [["ana-kit-1", -1, "private", []]],
      [["ben-kit-1", -1, "private", []]],
    ]);
  });

  it("makes no runner for none", async () => {
    const newRunner = vi.fn<() => Promise<Runner>>();

    await runnersWhoJudged(newRunner, 0, {
      category: "shoes",
      verdict: 0,
      day: "2026-11-10",
    });

    expect(newRunner).not.toHaveBeenCalled();
  });
});
