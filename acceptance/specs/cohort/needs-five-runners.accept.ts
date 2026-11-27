import { pieceIn, runnersWhoJudged, spec } from "../../dsl";

/**
 * Covers: call.cohort-five-runners
 */
export default spec(
  "the cohort shows in a Call only once five runners have judged the band",
  { surfaces: ["api"] },
  async ({ runner, newRunner, world, expect }) => {
    await world.weatherHolds({ feelsLikeC: 8, precip: "damp" });
    await pieceIn(runner, "Daily trainers", "shoes");
    await runnersWhoJudged(newRunner, 4, {
      category: "shoes",
      verdict: 0,
      day: "2026-11-10",
    });
    await world.nightPasses();
    const four = await runner.call.forHour("2026-11-20T07:00:00Z");

    await runnersWhoJudged(newRunner, 1, {
      category: "shoes",
      verdict: 0,
      day: "2026-11-11",
    });
    await world.nightPasses();
    const five = await runner.call.forHour("2026-11-20T07:00:00Z");

    expect(four.cohortRunners).toStrictEqual([]);
    expect(five.cohortRunners).toContain(5);
  },
);
