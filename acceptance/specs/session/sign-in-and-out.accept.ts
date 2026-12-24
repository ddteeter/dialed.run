import { ok, spec } from "../../dsl";

/**
 * Covers: session.sign-in, session.sign-out
 */
export default spec(
  "a runner signs in with their password, and out of that session alone",
  { surfaces: ["api"] },
  async ({ runner, newRunner, expect }) => {
    const another = await newRunner();
    ok(await another.session.signIn("own"));

    expect(await runner.session.signIn("wrong")).toStrictEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await runner.session.signedInAs()).toBeUndefined();

    ok(await runner.session.signIn("own"));
    expect(await runner.session.signedInAs()).toBe(runner.handle);

    ok(await runner.session.signOut());
    expect(await runner.session.signedInAs()).toBeUndefined();
    expect(await another.session.signedInAs()).toBe(another.handle);
  },
);
