import { ok, spec, trainersWornOnce } from "../../dsl";

/**
 * Covers: closet.retired-keeps-its-miles
 */
export default spec(
  "a retired piece keeps its runs and its miles",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    const shoes = await trainersWornOnce(runner);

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
