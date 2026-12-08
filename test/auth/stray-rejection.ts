import process from "node:process";

import { expect } from "vitest";

/**
 * Run a call Better Auth refuses, and hold it to the one refusal expected.
 *
 * Better Auth's D1 adapter wrapper (`runWithAdapter`) lets a refusal
 * thrown inside an endpoint escape as an unhandled rejection *as well as*
 * answering it — the response is a correct 400, and the rejection is a
 * copy of it (see `test/auth/auth.test.ts` on the short password). Vitest
 * fails the file on any unhandled rejection unless a listener of the
 * test's own is registered, so this registers one for the call's
 * duration and asserts that what it caught is exactly that copy and
 * nothing else.
 */
export async function refused<T>(
  code: string,
  run: () => Promise<T>,
): Promise<T> {
  const strays: unknown[] = [];
  const listener = (reason: unknown): void => {
    strays.push(reason);
  };
  process.on("unhandledRejection", listener);
  try {
    const result = await run();
    // A rejection is reported after the microtasks that could handle it.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    for (const stray of strays) {
      expect(stray).toMatchObject({ body: { code } });
    }
    return result;
  } finally {
    process.off("unhandledRejection", listener);
  }
}
