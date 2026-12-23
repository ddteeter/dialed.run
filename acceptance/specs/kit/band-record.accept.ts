import { ok, ranIn, spec, topsJudged } from "../../dsl";

/**
 * Covers: kit.band-record
 */
export default spec(
  "a verdict counts in the band its run felt like, and in no other",
  { surfaces: ["api"] },
  async ({ runner, world, expect }) => {
    const { warm, light } = await topsJudged(world, runner, {
      warm: { feelsLikeC: 2, count: 1, from: "2026-11-01", verdict: 1 },
      light: { feelsLikeC: 12, count: 1, from: "2026-11-02", verdict: -1 },
    });
    const { kitId } = await ranIn(runner, [light, warm], {
      distanceKm: 8,
      minutes: 45,
      startedAt: "2026-11-03T07:00:00Z",
    });
    ok(await runner.runs.giveVerdict(kitId, 0, "private"));

    const mild = await runner.record.inBand(12);
    expect(mild.verdicts).toStrictEqual([
      { verdict: -1, count: 1 },
      { verdict: 0, count: 1 },
    ]);
    expect(mild.kitIds).toHaveLength(2);
    expect(mild.kitIds[0]).toBe(kitId);
    const cold = await runner.record.inBand(2);
    expect(cold.verdicts).toStrictEqual([{ verdict: 1, count: 1 }]);

    // Its own kit is left out: it is the one being judged.
    const none = { total: 0, dialed: 0, colder: 0, warmer: 0 };
    const pieces = await runner.record.ofKit(kitId, 12);
    expect(pieces).toHaveLength(2);
    expect(pieces).toStrictEqual(
      expect.arrayContaining([
        { ...none, pieceId: light, total: 1, colder: 1 },
        { ...none, pieceId: warm },
      ]),
    );
    expect(await runner.record.wearOf(warm, 12)).toStrictEqual({
      worn: 1,
      total: 2,
    });
  },
);
