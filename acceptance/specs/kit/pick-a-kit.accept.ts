import { ok, pieceIn, spec, topsJudged } from "../../dsl";

/**
 * Covers: kit.picker, kit.suggested
 */
export default spec(
  "a run is offered the closet, and the kit worn in weather like it",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    const old = await pieceIn(runner, "Worn-out cap", "headwear");
    ok(await runner.closet.retirePiece(old));
    const { warm, light } = await topsJudged(world, runner, {
      warm: { feelsLikeC: 2, count: 1, from: "2026-11-01", verdict: 0 },
      light: { feelsLikeC: 14, count: 1, from: "2026-11-02", verdict: 0 },
    });
    const { runId } = ok(
      await runner.runs.logRun({
        distanceKm: 7,
        minutes: 40,
        startedAt: "2026-11-05T07:00:00Z",
      }),
    );

    const before = await runner.runs.picker(runId);
    expect(before?.kitId).toBeUndefined();
    expect(before?.pieceIds).toHaveLength(2);
    expect(before?.pieceIds).toStrictEqual(
      expect.arrayContaining([light, warm]),
    );
    expect(await runner.runs.suggested(runId)).toStrictEqual([light]);

    const { kitId } = ok(await runner.runs.wear(runId, [light]));
    const after = await runner.runs.picker(runId);
    expect(after?.kitId).toBe(kitId);
  },
);
