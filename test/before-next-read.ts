import { vi } from "vitest";

import { env } from "../src/env";

/**
 * Runs `act` just before the next read whose SQL matches `query` reaches
 * D1, then lets that read run: the gap between two reads in one function,
 * where a row another request writes shows up in the second and not the
 * first. Fires once; the spy stays until the test's
 * `vi.restoreAllMocks()`. `act`'s own statements are prepared through the
 * same spy, so a pattern that matches them would fire on them first: keep
 * it to the read under test.
 */
export function beforeNextRead(
  query: RegExp,
  act: () => Promise<unknown>,
  binding: D1Database = env.DIALED_CORE,
): { fired: () => boolean } {
  const prepare = binding.prepare.bind(binding);
  let isFired = false;
  const first = async () => {
    if (isFired) return;
    isFired = true;
    await act();
  };
  vi.spyOn(binding, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    if (!query.test(sql)) return statement;
    const bind = statement.bind.bind(statement);
    statement.bind = (...values) => {
      const bound = bind(...values);
      const raw = bound.raw.bind(bound);
      const all = bound.all.bind(bound);
      vi.spyOn(bound, "raw").mockImplementation(async () => {
        await first();
        return raw();
      });
      vi.spyOn(bound, "all").mockImplementation(async () => {
        await first();
        return all();
      });
      return bound;
    };
    return statement;
  });
  return { fired: () => isFired };
}
