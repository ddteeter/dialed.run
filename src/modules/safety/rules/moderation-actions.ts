/**
 * The audit of what the Desk did to someone's content or account (task
 * 128 · SAF-5, SAF-6): `moderation_actions`, append-only.
 *
 * Every Desk action writes its row **in the same batch** as the change it
 * records — a removal with no record of who or why is exactly what a DMCA
 * takedown and the DSA's statement of reasons cannot have, and a record of
 * a removal that did not happen is worse.
 */
import { and, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { moderationActions } from "../../../db/schema-core";
import { newUlid } from "../../../lib/ids";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { nowSeconds } from "../../../lib/now";

type Db = ReturnType<typeof drizzle>;

export type ModerationAction =
  (typeof moderationActions.$inferInsert)["action"];

export interface ModerationRecord {
  /**
  Its id, when another row in the batch names it; minted otherwise.
  */
  id?: string | undefined;
  actorId: string;
  action: ModerationAction;
  subjectType: (typeof moderationActions.$inferInsert)["subjectType"];
  subjectId: string;
  subjectOwnerId: string;
  /**
  The operator's words, word for word.
  */
  reason: string;
  /**
  Where a quarantined object was moved to; absent for everything else.
  */
  preservedKey?: string | undefined;
  /**
  The run a removed entry or photo was on (R-140); absent for a profile.
  */
  runId?: string | undefined;
}

/**
 * The row, as a statement for the caller's batch — never awaited here,
 * because on its own it would record an action nothing took.
 */
export function moderationActionInsert(db: Db, record: ModerationRecord) {
  return db.insert(moderationActions).values({
    ...record,
    id: record.id ?? newUlid(),
    createdAt: nowSeconds(),
  });
}

/**
 * The row, only where `onlyIf` holds when the batch reaches it — for an
 * action that may not happen, so that its record does not happen either
 * (R-121: a force-rename that lost a race to another). Drizzle names every
 * column, in the table's order, so the select gives each one.
 */
export function moderationActionInsertWhere(
  db: Db,
  record: ModerationRecord,
  onlyIf: SQL,
) {
  const id = record.id ?? newUlid();
  // batch-unguarded -- it records nothing exactly when `onlyIf` says the
  // action did not happen, which is what it is for
  return db
    .insert(moderationActions)
    .select(
      sql`SELECT ${id}, ${record.actorId}, ${record.action}, ${record.subjectType}, ${record.subjectId}, ${record.subjectOwnerId}, ${record.reason}, ${orSqlNull(record.preservedKey)}, ${nowSeconds()}, ${orSqlNull(record.runId)} WHERE ${onlyIf}`,
    );
}

/**
 * Whether the action on record under `id` is this one: the same action on
 * the same subject, for the same reason. `undefined` when no action has
 * that id. For a press that draws its action's id (law 8b): a repeat of
 * it finds the record it made, and an id that made another does not pass
 * for it.
 */
export async function isRecordedAs(
  db: Db,
  id: string,
  record: Pick<
    ModerationRecord,
    "action" | "subjectType" | "subjectId" | "reason"
  >,
): Promise<boolean | undefined> {
  const named = eq(moderationActions.id, id);
  const isOnRecord = await hasRowWhere(
    db,
    moderationActions,
    moderationActions.id,
    named,
  );
  return isOnRecord
    ? hasRowWhere(
        db,
        moderationActions,
        moderationActions.id,
        and(
          named,
          eq(moderationActions.action, record.action),
          eq(moderationActions.subjectType, record.subjectType),
          eq(moderationActions.subjectId, record.subjectId),
          eq(moderationActions.reason, record.reason),
        ),
      )
    : undefined;
}

/**
 * Whether the Desk has already acted on this subject — so a second
 * takedown of something already gone answers "already removed" rather
 * than "not found" (`moderation_actions_subject`).
 */
export async function wasModerated(
  db: Db,
  subjectType: ModerationRecord["subjectType"],
  subjectId: string,
): Promise<boolean> {
  return hasRowWhere(
    db,
    moderationActions,
    moderationActions.id,
    and(
      eq(moderationActions.subjectType, subjectType),
      eq(moderationActions.subjectId, subjectId),
    ),
  );
}
