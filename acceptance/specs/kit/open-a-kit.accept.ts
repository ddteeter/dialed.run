import { ok, pieceIn, ranIn, spec } from "../../dsl";

/**
 * Covers: kit.open
 */
export default spec(
  "a kit opens for its runner, and for another once it is shared",
  { surfaces: ["api"] },
  async ({ runner, newRunner, expect }) => {
    const other = await newRunner();
    const tee = await pieceIn(runner, "Merino tee", "top");
    const { runId, kitId } = await ranIn(runner, [tee], {
      distanceKm: 9,
      minutes: 50,
      startedAt: "2026-11-06T07:00:00Z",
    });
    const kit = {
      kitId,
      runId,
      handle: runner.handle,
      pieceIds: [tee],
      verdict: 1,
    };

    ok(await runner.runs.giveVerdict(kitId, 1, "private"));
    expect(await runner.runs.openKit(kitId)).toStrictEqual({
      ...kit,
      audience: "private",
    });
    expect(await other.runs.openKit(kitId)).toBeUndefined();

    ok(await runner.runs.giveVerdict(kitId, 1, "shared"));
    expect(await other.runs.openKit(kitId)).toStrictEqual({
      ...kit,
      audience: "shared",
    });
  },
);
