import { ok, pieceIn, ranIn, spec } from "../../dsl";

/**
 * Covers: feed.shared-reaches-followers, feed.private-stays-out
 */
export default spec(
  "a shared kit reaches a follower's feed, and a private one does not",
  { surfaces: ["api"] },
  async ({ runner, newRunner, expect }) => {
    const follower = await newRunner();
    ok(await follower.feed.follow(runner.handle));
    const shoes = await pieceIn(runner, "Racing flats", "shoes");
    const shared = await ranIn(runner, [shoes], {
      distanceKm: 5,
      minutes: 25,
      startedAt: "2026-11-04T07:00:00Z",
    });
    const kept = await ranIn(runner, [shoes], {
      distanceKm: 6,
      minutes: 31,
      startedAt: "2026-11-05T07:00:00Z",
    });

    ok(await runner.runs.giveVerdict(shared.kitId, 1, "shared"));
    ok(await runner.runs.giveVerdict(kept.kitId, -1, "private"));

    expect(await follower.feed.following()).toStrictEqual([
      { handle: runner.handle, kitId: shared.kitId, verdict: 1 },
    ]);
  },
);
