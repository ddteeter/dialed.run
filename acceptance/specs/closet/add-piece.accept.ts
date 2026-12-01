import { ok, spec } from "../../dsl";

/**
 * Covers: closet.add-piece, closet.piece-needs-a-name
 */
export default spec(
  "a piece added is in the closet, untried",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    const shoes = ok(
      await runner.closet.addPiece({
        name: "Daily trainers",
        category: "shoes",
      }),
    );

    expect(
      await runner.closet.addPiece({ name: "", category: "top" }),
    ).toStrictEqual({ ok: false, reason: "invalid", field: "name" });
    expect(await runner.closet.pieces()).toStrictEqual([
      {
        pieceId: shoes.pieceId,
        name: "Daily trainers",
        category: "shoes",
        retired: false,
        runCount: 0,
        distanceKm: 0,
      },
    ]);
  },
);
