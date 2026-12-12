/**
 * An account flagged for an operator after an upheld intimate-image
 * removal (D-161 1; R-147). Nothing closes the account by itself: one
 * upheld report can be a mistake or a dispute, so a person decides, and
 * the terms' serious-breach clause stays the operator's call.
 *
 * **Derived, not stored.** The flag is what `moderation_actions` already
 * records: a Remove or takedown of the runner's kit, photo or garment
 * photo with the `intimate` statement, or their own delete of one under
 * such a review (`withdrawn`, design 232), and no decision on their account
 * since. A decision is a Close account, a Reopen, or a Keep account
 * (`keep`, written here). A later intimate removal flags the account
 * again. A flag column would be a second copy of a fact the audit rows
 * already hold.
 *
 * The removal's `reason` holds the statement word for word, with the
 * Desk's notice after it when one was given (`feed/moderation/moderation.ts`), so
 * the read matches the statement as a prefix.
 */
import { and, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import { moderationActions } from "../../../db/schema-core";

import { removalStatements } from "../rules";
import { moderationActionInsertWhere } from "../rules";

type Db = ReturnType<typeof drizzle<Record<string, never>>>;

const INTIMATE = removalStatements.intimate;

/**
The actions that remove a thing, and the ones that decide an account.
*/
const removing = ["remove", "takedown", "withdrawn"] as const;
const deciding = ["ban", "unban", "keep"] as const;

/**
The same table again, for the decision a removal is checked against.
*/
const DECISION = "account_decision";
const decision = alias(moderationActions, DECISION);

/**
 * The removals that flag their owner: intimate, and with no decision on
 * the owner's account at or after them. Over `moderationActions` as the
 * outer table.
 */
function unreviewedIntimateRemoval(): SQL {
  const removal = inArray(moderationActions.action, [...removing]);
  const intimate = sql`substr(${moderationActions.reason}, 1, ${INTIMATE.length}) = ${INTIMATE}`;
  const decided = sql`EXISTS (SELECT 1 FROM ${moderationActions} AS ${sql.identifier(DECISION)} WHERE ${decision.subjectType} = 'profile' AND ${decision.subjectId} = ${moderationActions.subjectOwnerId} AND ${inArray(decision.action, [...deciding])} AND ${decision.createdAt} >= ${moderationActions.createdAt})`;
  return sql`${removal} AND ${intimate} AND NOT ${decided}`;
}

/**
 * D8's Flagged filter, for `listAccounts`' `among` (`runners.ts`): the
 * owners of the removals that flag them, read from the audit rows, so the
 * read grows with removals rather than with accounts (#1602).
 */
export function flaggedAmong() {
  return {
    table: moderationActions,
    userId: moderationActions.subjectOwnerId,
    where: unreviewedIntimateRemoval(),
  };
}

/**
 * When each of these accounts was last flagged, by account; an account
 * not flagged has no entry. Reads `moderation_actions_owner`.
 */
export async function flaggedAtOf(
  db: Db,
  userIds: readonly string[],
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      userId: sql<string>`${moderationActions.subjectOwnerId}`,
      // Never null: a group exists only for a row that matched.
      at: sql<number>`max(${moderationActions.createdAt})`,
    })
    .from(moderationActions)
    .where(
      and(
        inArray(moderationActions.subjectOwnerId, [...userIds]),
        unreviewedIntimateRemoval(),
      ),
    )
    .groupBy(moderationActions.subjectOwnerId);
  return new Map(rows.map(({ userId, at }) => [userId, at]));
}

/**
 * How many accounts are flagged now, and since when, for Desk Today. A
 * scan of `moderation_actions`, read once a day by the digest and when an
 * operator opens the Desk. `oldest` is the earliest flagging removal
 * still undecided (Today's "OLDEST · 2D", R55·196); NULL when none is.
 */
export function flaggedCountOf(db: Db) {
  return db
    .select({
      rows: sql<number>`count(DISTINCT ${moderationActions.subjectOwnerId})`,
      oldest: sql<number | null>`min(${moderationActions.createdAt})`,
    })
    .from(moderationActions)
    .where(unreviewedIntimateRemoval());
}

/**
 * Keep account (D-161 1): the operator looked and the account stays. Its
 * audit row is the decision that clears the flag. Held to the flag the
 * page showed (`shownFlaggedAt`, `flaggedAtOf`'s time): a flagging
 * removal recorded after it writes no Keep, and the account stays
 * flagged with the newer date (`flagged_since`).
 */
export async function keepAccount(
  db: Db,
  userId: string,
  actorId: string,
  shownFlaggedAt: number,
): Promise<"kept" | "flagged_since"> {
  const newer = sql`${moderationActions.subjectOwnerId} = ${userId} AND ${moderationActions.createdAt} > ${shownFlaggedAt} AND ${unreviewedIntimateRemoval()}`;
  const kept = await moderationActionInsertWhere(
    db,
    {
      actorId,
      action: "keep",
      subjectType: "profile",
      subjectId: userId,
      subjectOwnerId: userId,
      reason: "Kept after an intimate-image removal",
    },
    sql`NOT EXISTS (SELECT 1 FROM ${moderationActions} WHERE ${newer})`,
  ).returning({ id: moderationActions.id });
  return kept.length > 0 ? "kept" : "flagged_since";
}

export { eq as _unused } from "drizzle-orm";
