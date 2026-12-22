import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";

import { LockRetryingDatabase } from "./busy-retry";
import { withLocalBindings } from "./local-bindings";

/**
 * Handles onto the same local D1 databases the dev server reads. Verified
 * bidirectional: rows written here are visible to `wrangler d1 execute
 * --local` and to the running dev server, and rows the dev server writes
 * (a signup, say) are readable here.
 */
export interface LocalDatabases {
  core: DrizzleD1Database;
  weather: DrizzleD1Database;
}

/**
 * Seeds e2e state by writing through Drizzle and the real schema, rather
 * than hand-written SQL that would bypass the contracts in
 * `src/lib/contracts.ts` and rot against schema changes.
 *
 * This runs in Node, NOT in the Worker — `src/env` re-exports
 * `cloudflare:workers` and cannot be imported here. `getPlatformProxy`
 * opens the bindings from `wrangler.jsonc` directly, so nothing test-only
 * is added to the deployed Worker.
 *
 * Every statement retries, briefly, while the server under test holds the
 * database's lock: the two processes share one SQLite file, and this is the
 * one place every seed and read passes through (`./busy-retry`).
 *
 * The runtime behind the handles is shared with the calls around this one
 * and closes itself (`./local-bindings`), so the handles are good only
 * inside `fn`.
 */
export async function withLocalDb<T>(
  fn: (db: LocalDatabases) => Promise<T>,
): Promise<T> {
  return withLocalBindings((env) =>
    fn({
      core: drizzle(new LockRetryingDatabase(env.DIALED_CORE)),
      weather: drizzle(new LockRetryingDatabase(env.DIALED_WEATHER)),
    }),
  );
}
