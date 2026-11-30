/**
 * Follow graph. `follows(follower_id, followee_id)` is the only table;
 * follower counts/following counts are COUNT(*) queries against its
 * covering index (docs/contracts.md) — no denormalized counters.
 */
import { and, eq, exists, sql } from "drizzle-orm";

import { follows, userProfiles } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";
import { rowWhere } from "../../../lib/sql/row-where";
import { runnerVisibleToViewer } from "../../safety/rules";
import { countWhere } from "../conditions";
import { ringFollowQuietly } from "./follow-notices";

function db() {
  return coreDb();
}

export async function follow(
  followerId: string,
  followeeId: string,
): Promise<void> {
  if (followerId === followeeId) return; // no self-follow, silently ignored
  // SA-L02: only a runner the follower may see, by H's own rule, can be
  // followed; anyone else is ignored as silently as a self-follow, so the
  // answer says nothing about who is there. The rule is the insert's own
  // WHERE, so it holds as the row lands, not as a read before it did.
  const inserted = await db()
    .insert(follows)
    .select(
      rowWhere(
        follows,
        { followerId, followeeId, createdAt: nowSeconds() },
        followeeStillVisible(followerId, followeeId),
      ),
    )
    .onConflictDoNothing()
    .returning({ at: follows.createdAt });
  // A follow that was already there rings nothing (R48·131).
  if (inserted.length > 0) await ringFollowQuietly(followerId, followeeId);
}

/**
 * Whether `followeeId` is a runner `followerId` may see, by H's rule, as
 * the statement runs.
 */
function followeeStillVisible(followerId: string, followeeId: string) {
  const visible = and(
    eq(userProfiles.userId, followeeId),
    runnerVisibleToViewer(followerId),
  );
  return exists(
    db()
      .select({ one: sql`1` })
      .from(userProfiles)
      .where(visible),
  );
}

export async function unfollow(
  followerId: string,
  followeeId: string,
): Promise<void> {
  await db()
    .delete(follows)
    .where(
      and(
        eq(follows.followerId, followerId),
        eq(follows.followeeId, followeeId),
      ),
    );
}

// fallow-ignore-next-line code-duplication -- isFollowing and hasReacted both delegate to hasRowWhere; following someone and finding an entry useful are different facts over different tables
export async function isFollowing(
  followerId: string,
  followeeId: string,
): Promise<boolean> {
  return hasRowWhere(
    db(),
    follows,
    follows.followeeId,
    and(eq(follows.followerId, followerId), eq(follows.followeeId, followeeId)),
  );
}

export async function followerCount(userId: string): Promise<number> {
  return countWhere(db(), follows, eq(follows.followeeId, userId));
}

export async function followingCount(userId: string): Promise<number> {
  return countWhere(db(), follows, eq(follows.followerId, userId));
}
