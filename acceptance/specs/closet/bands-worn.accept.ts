import { judgedAt, pieceIn, spec } from "../../dsl";

/**
 * Covers: closet.bands-worn
 */
// fallow-ignore-next-line code-duplication -- the frame every spec opens with, then two unrelated pieces; it rhymes with call/flagged-piece-not-chosen only in shape
export default spec(
  "a piece counts the bands it has a record in",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    const worn = await pieceIn(runner, "Daily trainers", "shoes");
    const unworn = await pieceIn(runner, "Race flats", "shoes");
    const wornDialed = { count: 1, pieceIds: [worn], verdict: 0 } as const;
    await judgedAt(world, runner, {
      ...wornDialed,
      feelsLikeC: 12,
      from: "2026-10-01",
    });
    await judgedAt(world, runner, {
      ...wornDialed,
      feelsLikeC: 2,
      from: "2026-10-10",
    });

    expect(await runner.closet.bandsWorn(worn)).toBe(2);
    expect(await runner.closet.bandsWorn(unworn)).toBe(0);
  },
);
