import { CALL_THRESHOLD, judgedRuns, pieceIn, spec } from "../../dsl";

/**
 * Covers: call.below-threshold
 */
export default spec(
  "a runner a verdict short of the threshold gets no Call yet",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    await world.weatherHolds({ feelsLikeC: 12, precip: "dry" });
    const shoes = await pieceIn(runner, "Daily trainers", "shoes");
    await judgedRuns(
      runner,
      CALL_THRESHOLD - 1,
      { pieceIds: [shoes], verdict: 0 },
      "2026-10-01",
    );
    const short = await runner.call.forHour("2026-11-20T07:00:00Z");

    await judgedRuns(
      runner,
      1,
      { pieceIds: [shoes], verdict: 0 },
      "2026-10-20",
    );
    const reached = await runner.call.forHour("2026-11-20T07:00:00Z");

    expect(short.confidence).toBe("below-threshold");
    expect(short.verdictsSoFar).toBe(CALL_THRESHOLD - 1);
    expect(short.kit).toStrictEqual([]);
    expect(reached.confidence).not.toBe("below-threshold");
    expect(reached.kit).toContain(shoes);
  },
);
