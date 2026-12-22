import { sql } from "drizzle-orm";

import { primaryCoreDb } from "../src/env";
import type { RateLimitKind } from "../src/lib/contracts/rate-limits";

/**
 * `work` run while the database fails every count of `kind`: a trigger
 * aborts the upsert, as D1 does when it is overloaded, so the code under
 * test meets a real failed statement. The trigger goes whatever happens.
 */
export async function withFailingCount<T>(
  kind: RateLimitKind,
  work: () => Promise<T>,
): Promise<T> {
  const db = primaryCoreDb();
  await db.run(
    sql.raw(
      `CREATE TRIGGER failing_count BEFORE INSERT ON rate_limits WHEN NEW.kind = '${kind}' BEGIN SELECT RAISE(ABORT, 'overloaded'); END`,
    ),
  );
  try {
    return await work();
  } finally {
    await db.run(sql.raw("DROP TRIGGER failing_count"));
  }
}
