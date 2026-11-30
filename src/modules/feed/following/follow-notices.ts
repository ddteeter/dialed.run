/**
 * Follow notifications (D-168; round 48 #131). A follow rings the bell
 * with "@ada followed you."; more follows while that row is unread join it
 * as "@ada and 3 others followed you.", naming the newest. Nothing is sent
 * for a runner either side has blocked, and a follower rings a runner at
 * most once in 30 days, so an unfollow and refollow does not ring twice.
 * No email, and no setting (R48·131d).
 */
import { and, eq, not, sql, type SQL } from "drizzle-orm";

import {
  blocks,
  followNotices,
  notifications,
  userProfiles,
} from "../../../db/schema-core";
import { primaryCoreDb } from "../../../env";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { rowWhere } from "../../../lib/sql/row-where";
import { notificationInsertWhere } from "../../notifications";
import { captureException } from "../../ops/sentry";

/**
 * How long after a ring a follower stays quiet on the same runner's bell.
 */
export const RING_QUIET_SECONDS = 30 * 24 * 60 * 60;

/**
 * The bell row's words: the newest follower, and how many joined before.
 */
export function followBody(handle: string, others: number): string {
  if (others === 0) return `@${handle} followed you.`;
  const noun = others === 1 ? "other" : "others";
  return `@${handle} and ${String(others)} ${noun} followed you.`;
}

type Db = ReturnType<typeof primaryCoreDb>;

/**
 * Whether either runner blocked the other, as the statement runs.
 */
function eitherBlocked(followerId: string, followeeId: string): SQL {
  return sql`exists (select 1 from ${blocks} where (${blocks.blockerId} = ${followeeId} and ${blocks.blockedId} = ${followerId}) or (${blocks.blockerId} = ${followerId} and ${blocks.blockedId} = ${followeeId}))`;
}

/**
 * What decides the ring, read in one round trip from the primary: a
 * replica a second behind would ring twice for one double-tap. The
 * follower's row carries when this follower last rang as a subquery, so
 * a follower with no profile answers nothing at all. A block is not read
 * here: each write in the ring's batch carries that rule itself.
 */
async function ringState(db: Db, followerId: string, followeeId: string) {
  const unreadFollow = and(
    eq(notifications.userId, followeeId),
    eq(notifications.kind, "followed"),
    eq(notifications.read, false),
  );
  const [follower, unread] = await db.batch([
    db
      .select({
        handle: userProfiles.username,
        rungAt: sql<
          number | null
        >`(select ${followNotices.rungAt} from ${followNotices} where ${followNotices.followeeId} = ${followeeId} and ${followNotices.followerId} = ${followerId})`,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, followerId)),
    db
      .select({ id: notifications.id, groupId: notifications.subjectId })
      .from(notifications)
      .where(unreadFollow),
  ]);
  return { follower: follower[0], unread: unread[0] };
}

/**
 * The follower's ring on the followee's bell, landing only if `onlyIf`
 * holds as it runs.
 */
function ringUpsert(
  db: Db,
  ring: { followerId: string; followeeId: string; groupId: string; at: number },
  onlyIf: SQL,
) {
  const set = { notificationId: ring.groupId, rungAt: ring.at };
  const row = {
    followeeId: ring.followeeId,
    followerId: ring.followerId,
    ...set,
  };
  // batch-unguarded -- every write in the ring's batch carries the same
  // `onlyIf`, so when it misses here it misses there, and nothing is rung
  return db
    .insert(followNotices)
    .select(rowWhere(followNotices, row, onlyIf))
    .onConflictDoUpdate({
      target: [followNotices.followeeId, followNotices.followerId],
      set,
    });
}

/**
 * Rings the followee's bell for a follow that just landed, or does
 * nothing it should not. The ring and the row it joins go in one batch,
 * and each write carries "neither runner blocked the other" in its own
 * WHERE, so the rule holds as the batch runs, not only as it was read.
 */
export async function ringFollow(
  followerId: string,
  followeeId: string,
): Promise<void> {
  const db = primaryCoreDb();
  const now = nowSeconds();
  const { follower, unread } = await ringState(db, followerId, followeeId);
  if (follower?.handle == undefined) return;
  const { handle, rungAt } = follower;
  if (rungAt !== null && rungAt > now - RING_QUIET_SECONDS) return;
  const ring = { followerId, followeeId, at: now };
  const unblocked = not(eitherBlocked(followerId, followeeId));
  if (unread?.groupId == undefined) {
    const groupId = newUlid();
    await db.batch([
      ringUpsert(db, { ...ring, groupId }, unblocked),
      notificationInsertWhere(
        db,
        {
          userId: followeeId,
          kind: "followed",
          subjectId: groupId,
          linkId: followerId,
          body: followBody(handle, 0),
          createdAt: now,
        },
        unblocked,
      ),
    ]);
    return;
  }
  const joined = await db.$count(
    followNotices,
    eq(followNotices.notificationId, unread.groupId),
  );
  const body = followBody(handle, joined);
  const stillUnread = and(
    eq(notifications.id, unread.id),
    eq(notifications.read, false),
  );
  await db.batch([
    ringUpsert(db, { ...ring, groupId: unread.groupId }, unblocked),
    // A group has no one follower to open (R48·131c), so no link id. Still
    // unread, or the runner read it in between and the ring joins nothing.
    // batch-unguarded -- by design a group the runner read in between keeps its
    // body: the ring before it still lands, so the same follower stays quiet
    // for the thirty days, and joins nothing. A block in between lands
    // neither write: the ring carries the same rule
    db
      .update(notifications)
      .set({ body, linkId: sql`NULL`, createdAt: now })
      .where(and(stillUnread, unblocked)),
  ]);
}

/**
 * The follow's secondary half (law 5): a ring that fails never fails the
 * follow. The failure goes to Sentry with both runners, and the bell says
 * nothing, which is what a missing ring already says.
 */
export async function ringFollowQuietly(
  followerId: string,
  followeeId: string,
  ring: typeof ringFollow = ringFollow,
  report: typeof captureException = captureException,
): Promise<void> {
  try {
    await ring(followerId, followeeId);
  } catch (error) {
    report(error, { area: "follow-notice", followerId, followeeId });
  }
}
