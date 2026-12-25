import { ok, spec } from "../../dsl";

/**
 * Covers: health.one-run
 */
export default spec(
  "a workout sent twice from Apple Health is one run, for its runner alone",
  { surfaces: ["api"] },
  async ({ runner, newRunner, expect }) => {
    const another = await newRunner();
    // On a treadmill, so the run waits for no weather.
    const workout = {
      workoutId: "7f0c1f8e-3f0b-4b57-9a5e-2d1c6b7a8e90",
      distanceKm: 10,
      minutes: 55,
      startedAt: "2026-11-02T06:30:00Z",
      indoor: true,
    };

    const first = ok(await runner.runs.sendWorkout(workout));
    const again = ok(await runner.runs.sendWorkout(workout));

    expect(first.wasThere).toBe(false);
    expect(again).toStrictEqual({ runId: first.runId, wasThere: true });
    expect(await runner.runs.history()).toHaveLength(1);
    expect(await runner.runs.openRun(first.runId)).toStrictEqual({
      runId: first.runId,
      distanceKm: 10,
      minutes: 55,
      verdict: undefined,
      indoor: true,
      fromHealth: true,
    });
    expect(await another.runs.openRun(first.runId)).toBeUndefined();
  },
);
