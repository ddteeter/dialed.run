import { spec, topsJudged } from "../../dsl";

/**
 * Covers: call.flagged-not-chosen
 */
export default spec(
  "a piece flagged as too much at a feel is not the Call's pick there",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    const { warm, light } = await topsJudged(world, runner, {
      warm: {
        feelsLikeC: 18,
        count: 8,
        from: "2026-09-01",
        verdict: 1,
        flag: "too_much",
      },
      light: { feelsLikeC: 18, count: 8, from: "2026-10-01", verdict: 0 },
    });

    const call = await runner.call.forHour("2026-11-20T07:00:00Z");

    expect(call.kit).toContain(light);
    expect(call.kit).not.toContain(warm);
  },
);
