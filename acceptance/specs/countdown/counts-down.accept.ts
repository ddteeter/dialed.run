import { CALL_THRESHOLD, judgedAt, pieceIn, spec } from "../../dsl";

/**
 * Covers: call.counts-down
 */
export default spec(
  "each verdict given is one fewer to go before the first Call",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    expect(await runner.call.verdictsToGo()).toBe(CALL_THRESHOLD);

    await judgedAt(world, runner, {
      feelsLikeC: 12,
      count: 2,
      from: "2026-10-01",
      pieceIds: [await pieceIn(runner, "Daily trainers", "shoes")],
      verdict: 0,
    });

    expect(await runner.call.verdictsToGo()).toBe(CALL_THRESHOLD - 2);
  },
);
