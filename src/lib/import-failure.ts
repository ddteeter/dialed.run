import { z } from "zod";

import { textUpTo } from "./sized";

/**
 * The opening words of a failed `import()` in each engine: Chromium,
 * Firefox, WebKit. A route's script that never arrived rejects with one of
 * them (#1251), and it is a `TypeError`, which `classifyFailure` would
 * otherwise read as a dropped connection.
 *
 * TanStack's `isModuleNotFoundError` (`@tanstack/router-core`) is the
 * predicate that decides when the router itself reloads on a failed
 * import. It is not ours to import (the package is not one of ours, only
 * the router's), so its strings are read here, and
 * `test/lib/import-failure.node.test.ts` reads TanStack's source and fails
 * the day the two lists differ.
 */
export const MODULE_LOAD_FAILURE_OPENINGS = [
  "Failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "Importing a module script failed",
] as const;

/**
 * A failed import's message names the script's address after one of the
 * openings: far inside this, and nothing longer is read as one.
 */
const FAILURE_MESSAGE_MAX = 4096;

const withMessage = z.object({ message: textUpTo(FAILURE_MESSAGE_MAX) });

/**
 * Whether `error` is a script that failed to load: a stale tab asking for a
 * chunk a deploy removed, or a browser holding on to a failed import.
 */
export function isModuleLoadFailure(error: unknown): boolean {
  const parsed = withMessage.safeParse(error);
  return (
    parsed.success &&
    MODULE_LOAD_FAILURE_OPENINGS.some((opening) =>
      parsed.data.message.startsWith(opening),
    )
  );
}
