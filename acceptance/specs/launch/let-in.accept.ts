import { spec } from "../../dsl";

/**
 * Covers: launch.let-in
 */
export default spec(
  "a new runner who confirmed and has a handle is let in, with onboarding still to do",
  { surfaces: ["api"] },
  async ({ runner, expect }) => {
    expect(await runner.launch.open()).toStrictEqual({
      isConfirmed: true,
      gate: "has-handle",
      temperature: "f",
      distance: "mi",
      isOnboarding: true,
    });
  },
);
