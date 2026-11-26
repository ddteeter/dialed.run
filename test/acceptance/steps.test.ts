import { describe, expect, it, vi } from "vitest";

import {
  accepted,
  pieceIn,
  ranIn,
  refused,
  RefusedError,
  type Runner,
} from "../../acceptance/dsl";

const RUN = { distanceKm: 10, minutes: 55, startedAt: "2026-11-01T07:00:00Z" };

/**
A runner whose every port is a mock, answering what each test sets.
*/
function fakeRunner() {
  const addPiece = vi.fn<Runner["closet"]["addPiece"]>();
  const logRun = vi.fn<Runner["runs"]["logRun"]>();
  const wear = vi.fn<Runner["runs"]["wear"]>();
  const runner: Runner = {
    handle: "sam",
    closet: { addPiece, retirePiece: vi.fn(), pieces: vi.fn() },
    runs: { logRun, wear, giveVerdict: vi.fn(), history: vi.fn() },
    feed: { follow: vi.fn(), following: vi.fn() },
  };
  return { runner, addPiece, logRun, wear };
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
