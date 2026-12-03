/**
 * Blocking (W2), which is the runner's own tool and not ours.
 *
 * Three properties the artboard states as copy, implemented here as
 * behaviour, because copy that the code contradicts is worse than no copy:
 *
 * - **Both directions.** "They can't see your entries, your closet, or find
 *   you in search" *and* "You won't see them in the feed or in search". One
 *   row, read from both ends — which is why `blocks_blocked` exists as well
 *   as the primary key.
 * - **Quiet.** Nothing notifies the blocked runner, and nothing renders a
 *   list anyone else can see. There is no notification insert here at all;
 *   that absence is the feature.
 * - **Still counts anonymously.** A blocked runner's verdicts stay in the
 *   conditions aggregate, because those name nobody. Nothing in this file
 *   is imported by the consensus path, and `blocks.test.ts` pins that from
 *   the outside so the carve-out cannot rot.
 */
import { and, count, eq, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { blocks, follows, userProfiles } from "../../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../../env";
import type { PrimaryCoreDb } from "../../../env";
import { heldDelete } from "../../../lib/sql/held-delete";
import { columnSetAmong } from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { keyRow } from "../../ops/create-keys";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { counted } from "../limits";

function db() {
  return coreDb();
}

export class SelfBlockError extends Error {
  constructor() {
    super("a runner cannot block themselves");
  }
}

/**
A key row's target when what the key made is someone else's.
*/
const NAMES_NOBODY = "";

/**
 * Blocks `blockedId` for `blockerId`. Idempotent: blocking someone already
 * blocked is a no-op, not an error, because the UI offers no way to tell
 * and a retried submit must not fail (law 8b).
 *
 * **A press's key outlives the block** (design 324, #1405): a Block from a
 * screen carries one, written in the block's batch and kept after an
 * Unblock, so a late duplicate of the press after the runner unblocked
 * (and the two followed each other again) finds it and changes nothing.
 *
 * **A conditional insert** (design 232): a row is written only for a
 * runner who exists (has a profile, as anyone a runner can see does), so
 * an invented id writes nothing, and keeps no key. There is no cap on how
 * many (owner, 2026-11-16): a real block is one small row.
 */
export async function blockRunner(
  blockerId: string,
  blockedId: string,
  key?: string,
): Promise<void> {
  const database = primaryCoreDb();
  const writes = blockWrites(database, blockerId, blockedId);
  if (key === undefined) {
    await database.batch(writes);
    return;
  }
  const runnerThere = runnerExists(blockedId);
  // The press's key first, and guarded: a press already answered, even
  // by a twin that ran alongside this one, writes nothing at all, and nor
  // does one for a runner who is not there (`runnerExists`).
  await runGuarded(database, [
    ...guarded(
      database,
      keyRow(database, {
        userId: blockerId,
        kind: "block",
        key,
        // Names nobody: the key outlives the block, and the blocked
        // runner's purge, which forgets them everywhere, could not find
        // it. Only the key is ever read.
        targetId: NAMES_NOBODY,
        while: runnerThere,
      }),
      "block-press",
    ),
    ...writes,
  ]);
}

/**
 * A block's two writes, for a batch: the block, only of a runner who
 * exists (design 232) and only while `also` holds as the batch runs, and
 * the end of the pair's follows, both ways (SA-L02), only where a block
 * then stands. `blockRunner` runs them alone; W1's Send and block runs
 * them in the report's own batch (#1472).
 */
export function blockWrites(
  database: PrimaryCoreDb,
  blockerId: string,
  blockedId: string,
  also: SQL = sql`1`,
) {
  if (blockerId === blockedId) throw new SelfBlockError();
  // The pair's follows, in either direction. Built before the batch so the
  // predicate is not nested inside the batch call.
  const pairFollows = or(
    followBetween(blockerId, blockedId),
    followBetween(blockedId, blockerId),
  );
  const blockStands = sql`exists (select 1 from ${blocks} where ${blocks.blockerId} = ${blockerId} and ${blocks.blockedId} = ${blockedId})`;
  return [
    // Drizzle names every column of `blocks`, in the table's order.
    // batch-unguarded -- the delete after it is held to a block standing,
    // so one that did not land ends no follows unless one already stood
    database
      .insert(blocks)
      .select(
        sql`select ${blockerId}, ${blockedId}, ${nowSeconds()} where ${runnerExists(blockedId)} and ${also}`,
      )
      .onConflictDoNothing(),
    // batch-unguarded -- a pair with no follow between them has none to end,
    // and they end only where the block before it stands (`blockStands`)
    database.delete(follows).where(and(pairFollows, blockStands)),
  ] as const;
}

/**
Whether `userId` is a runner: one with a profile, as anyone a runner can see is.
*/
function runnerExists(userId: string): SQL {
  return sql`exists (select 1 from ${userProfiles} where ${userProfiles.userId} = ${userId})`;
}

/**
How many runners `blockerId` has blocked: Settings' line, without the roster.
*/
export async function blockedCount(blockerId: string): Promise<number> {
  const rows = await db()
    .select({ n: count() })
    .from(blocks)
    .where(eq(blocks.blockerId, blockerId));
  return counted(rows);
}

// The block row running from `blockerId` to `blockedId`, if there is one.
function blockBetween(blockerId: string, blockedId: string) {
  return and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId));
}

// The follow row running from `followerId` to `followeeId`, if there is one.
function followBetween(followerId: string, followeeId: string) {
  return and(
    eq(follows.followerId, followerId),
    eq(follows.followeeId, followeeId),
  );
}

/**
 * Unblocks, taking effect immediately. W2: "Unblocking takes effect
 * immediately and doesn't re-follow anyone" — so this touches `blocks` and
 * nothing else. Restoring a follow would be inventing an intent.
 *
 * **Held to the block W2 listed** (design 324, #1405), by when it was
 * made: a late duplicate of an Unblock, after the runner blocked them
 * again, is refused and leaves the new block. The roster read the time
 * after the block was made, so only a block, a load, the press and a
 * second block all in one second could share it. A block that is gone
 * (a retry of an Unblock that landed) is done.
 */
export async function unblockRunner(
  blockerId: string,
  shown: Readonly<{ userId: string; blockedAt: number }>,
): Promise<void> {
  const pair = blockBetween(blockerId, shown.userId);
  const asShown = and(pair, eq(blocks.createdAt, shown.blockedAt));
  const undone = await heldDelete(db(), blocks, { asShown, stands: pair });
  if (undone === "changed") throw changedSinceLoaded();
}

/**
 * The singleton case of `blockedAmong`, expressed as one.
 *
 * Written out as its own `hasRowWhere` first, which gave the module two
 * spellings of "is this pair blocked" and left the clone detector right to
 * say so. One query shape now serves both, and `blocks_pk` leads on
 * `blocker_id` so a one-element `inArray` is the same index seek the
 * two-`eq` predicate was.
 */
export async function isBlocked(
  blockerId: string,
  blockedId: string,
): Promise<boolean> {
  const blocked = await blockedAmong(blockerId, [blockedId]);
  return blocked.has(blockedId);
}

/**
 * Every user id this viewer must not see and must not be seen by — their
 * own blocks and the blocks against them, in one read.
 *
 * **One query with an OR, not two.** The caller needs the union, and
 * issuing two reads to union them in memory bills D1 twice for an answer
 * one index pass gives. Both sides are index-served: `blocks_pk` leads on
 * `blocker_id`, `blocks_blocked` on `blocked_id`.
 */
export async function hiddenCounterpartIds(
  viewerId: string,
): Promise<string[]> {
  const rows = await db()
    .select({
      blockerId: blocks.blockerId,
      blockedId: blocks.blockedId,
    })
    .from(blocks)
    .where(or(eq(blocks.blockerId, viewerId), eq(blocks.blockedId, viewerId)));
  // Whichever end is not the viewer is the counterpart. A self-block cannot
  // exist (blockRunner refuses it), so this never returns the viewer.
  return rows.map((row) =>
    row.blockerId === viewerId ? row.blockedId : row.blockerId,
  );
}

export interface BlockedRunner {
  userId: string;
  username: string | undefined;
  blockedAt: number;
}

/**
 * The W2 roster. Empty is the normal case — the artboard says so, and the
 * screen is built around the explanation rather than the list — so this
 * returning nothing is not an edge case to guard.
 */
export async function blockedRunners(
  blockerId: string,
): Promise<BlockedRunner[]> {
  // One joined read, not a read plus an `IN` over its results. The pair
  // needed an `if (rows.length === 0)` in front of it, and that guard was
  // a branch no test could see: drizzle turns an empty `inArray` into a
  // predicate that matches nothing, so removing it changed no answer —
  // only the number of round trips. A LEFT JOIN has neither problem, and
  // it is left rather than inner because a blocked account may have no
  // profile row and must still appear on the roster.
  // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; blockedRunners reads a runner's blocks with each blocked handle, a fact no other query states
  const rows = await db()
    .select({
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; blockedRunners reads a runner's blocks with each blocked handle, a fact no other query states
      blockedId: blocks.blockedId,
      createdAt: blocks.createdAt,
      username: userProfiles.username,
    })
    .from(blocks)
    .leftJoin(
      userProfiles,
      and(eq(userProfiles.userId, blocks.blockedId), notBlockedBack(blockerId)),
    )
    .where(eq(blocks.blockerId, blockerId));

  return rows.map((row) => ({
    userId: row.blockedId,
    username: row.username ?? undefined,
    blockedAt: row.createdAt,
  }));
}

/**
 * SA-M8: a runner who has blocked the roster's owner back is listed without
 * a handle, so the row can still be unblocked and the handle is never read
 * across a block. A probe on `blocks_pk` (blocker, blocked) per row.
 */
const back = alias(blocks, "back");
function notBlockedBack(blockerId: string) {
  return sql`not exists (select 1 from ${blocks} as ${sql.identifier("back")} where ${back.blockerId} = ${blocks.blockedId} and ${back.blockedId} = ${blockerId})`;
}

/**
 * Which of these users this viewer has blocked — the read a "who reported
 * whom" list needs, kept here so `blocks` has one reader.
 */
export async function blockedAmong(
  blockerId: string,
  candidateIds: readonly string[],
): Promise<Set<string>> {
  // The membership clause is `columnSetAmong`'s to build, which is what
  // stops this returning every runner the blocker has ever blocked rather
  // than the ones on the page being filtered.
  return columnSetAmong(
    db(),
    blocks,
    blocks.blockedId,
    blocks.blockedId,
    candidateIds,
    eq(blocks.blockerId, blockerId),
  );
}
