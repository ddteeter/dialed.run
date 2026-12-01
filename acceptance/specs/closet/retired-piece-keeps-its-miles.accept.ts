import { ok, pieceIn, ranIn, spec } from "../../dsl";

/**
 * Covers: closet.retired-keeps-its-miles
 */
export default spec(
  "a retired piece keeps its runs and its miles",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    const shoes = await pieceIn(runner, "Daily trainers", "shoes");
    const { kitId } = await ranIn(runner, [shoes], {
      distanceKm: 10,
      minutes: 55,
      startedAt: "2026-11-01T07:00:00Z",
    });
    ok(await runner.runs.giveVerdict(kitId, 0, "private"));

    ok(await runner.closet.retirePiece(shoes));

    expect(await runner.closet.pieces()).toStrictEqual([
      expect.objectContaining({
        pieceId: shoes,
        retired: true,
        runCount: 1,
        distanceKm: 10,
      }),
    ]);
  },
);
