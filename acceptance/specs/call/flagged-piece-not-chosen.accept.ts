import { judgedRuns, pieceIn, spec } from "../../dsl";

/**
 * Covers: call.flagged-not-chosen
 */
export default spec(
  "a piece flagged as too much at a feel is not the Call's pick there",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    const longSleeve = await pieceIn(runner, "Long sleeve", "top");
    const singlet = await pieceIn(runner, "Race singlet", "top");
    await world.weatherHolds({ feelsLikeC: 18, precip: "dry" });
    await judgedRuns(
      runner,
      8,
      {
        pieceIds: [longSleeve],
        verdict: 1,
        flags: [{ pieceId: longSleeve, flag: "too_much" }],
      },
      "2026-09-01",
    );
    await judgedRuns(
      runner,
      8,
      { pieceIds: [singlet], verdict: 0 },
      "2026-10-01",
    );

    const call = await runner.call.forHour("2026-11-20T07:00:00Z");

    expect(call.kit).toContain(singlet);
    expect(call.kit).not.toContain(longSleeve);
  },
);
