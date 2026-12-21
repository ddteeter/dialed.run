import { and, eq } from "drizzle-orm";

import { follows } from "../../../db/schema-core";

/**
 * The follow running from `followerId` to `followeeId`, if there is one,
 * by the table's key. Here, below both: `feed` owns the table and follows
 * by it, and a block ends the pair's follows by it, where `safety` may not
 * import `feed`.
 */
export function followBetween(followerId: string, followeeId: string) {
  return and(
    eq(follows.followerId, followerId),
    eq(follows.followeeId, followeeId),
  );
}
