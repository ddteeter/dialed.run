import { spec, trainersWornOnce } from "../../dsl";

/**
 * Covers: closet.open-piece
 */
export default spec(
  "a piece opens with its record, for its runner alone",
  { surfaces: ["api"] },
  async ({ runner, newRunner, expect }) => {
    const shoes = await trainersWornOnce(runner);
    const another = await newRunner();

    expect(await runner.closet.openPiece(shoes)).toStrictEqual({
      pieceId: shoes,
      name: "Daily trainers",
      category: "shoes",
      retired: false,
      runCount: 1,
      distanceKm: 10,
    });
    expect(await another.closet.openPiece(shoes)).toBeUndefined();
  },
);
