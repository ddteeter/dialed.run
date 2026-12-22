/**
 * Follow graph. `follows(follower_id, followee_id)` is the only table;
 * follower counts/following counts are COUNT(*) queries against its
 * covering index (docs/contracts.md) — no denormalized counters.
 */
import { and, eq, exists, sql } from "drizzle-orm";

import { follows, userProfiles } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { takeBackAsShown } from "../../../lib/sql/held-delete";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";
import { rowWhere } from "../../../lib/sql/row-where";
import { followBetween } from "../../safety/reports";
import { runnerVisibleToViewer } from "../../safety/rules";
import { countWhere } from "../conditions";
import { ringFollowQuietly } from "./follow-notices";

function db() {
  return coreDb();
}

/**
 * Follows `followeeId`, and answers when: the time the pill holds its next
 * Unfollow to (#1831). One already followed answers the time it stands
 * from. One that is ignored answers a time too, so the answer says nothing
 * about who is there.
 */
export async function follow(
  followerId: string,
  followeeId: string,
): Promise<number> {
  const at = nowSeconds();
  if (followerId === followeeId) return at; // no self-follow, silently ignored
  // SA-L02: only a runner the follower may see, by H's own rule, can be
  // followed; anyone else is ignored as silently as a self-follow, so the
  // answer says nothing about who is there. The rule is the insert's own
  // WHERE, so it holds as the row lands, not as a read before it did.
  const inserted = await db()
    .insert(follows)
    .select(
      rowWhere(
        follows,
        { followerId, followeeId, createdAt: at },
        followeeStillVisible(followerId, followeeId),
      ),
    )
    .onConflictDoNothing()
    .returning({ at: follows.createdAt });
  if (inserted.length === 0) {
    // Already followed: since when, asked under the insert's own rule. A
    // runner no longer visible is answered `at`, follow or no follow.
    const standing = and(
      followBetween(followerId, followeeId),
      followeeStillVisible(followerId, followeeId),
    );
    const since = await firstColumnWhere(
      db(),
      follows,
      follows.createdAt,
      standing,
    );
    return since ?? at;
  }
  // A follow that was already there rings nothing (R48·131).
  await ringFollowQuietly(followerId, followeeId);
  return at;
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
      // fallow-ignore-next-line code-duplication -- follows and blocks are different facts over different tables; what must change together is takeBackAsShown, and what rhymes is each side's calls
      .where(visible),
  );
}

/**
 * Takes back the follow the page showed, by when it was made (#1831,
 * `takeBackAsShown`).
 */
export async function unfollow(
  followerId: string,
  shown: Readonly<{ userId: string; followedAt: number }>,
): Promise<void> {
  await takeBackAsShown(
    db(),
    follows,
    followBetween(followerId, shown.userId),
    { at: follows.createdAt, shown: shown.followedAt },
  );
}

/**
When `followerId` followed `followeeId`, or nothing while they don't.
*/
export async function followedSince(
  followerId: string,
  followeeId: string,
): Promise<number | undefined> {
  return firstColumnWhere(
    db(),
    follows,
    follows.createdAt,
    followBetween(followerId, followeeId),
  );
}

export async function followerCount(userId: string): Promise<number> {
  return countWhere(db(), follows, eq(follows.followeeId, userId));
}

export async function followingCount(userId: string): Promise<number> {
  return countWhere(db(), follows, eq(follows.followerId, userId));
}
