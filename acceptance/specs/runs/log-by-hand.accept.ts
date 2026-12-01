import { ok, spec } from "../../dsl";

/**
 * Covers: runs.log-by-hand
 */
export default spec(
  "a run entered by hand is in the runs, waiting for its verdict",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    const run = ok(
      await runner.runs.logRun({
        distanceKm: 8,
        minutes: 42,
        startedAt: "2026-11-02T06:30:00Z",
      }),
    );

    expect(await runner.runs.history()).toStrictEqual([
      { runId: run.runId, distanceKm: 8, minutes: 42, verdict: undefined },
    ]);
  },
);
