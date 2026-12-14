import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { ZodType } from "zod";

import type { GaveUpKind } from "../../../lib/contracts/gave-up";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import {
  DEAD_LETTER_REASON,
  type GaveUpFact,
  type GiveUpHandlers,
} from "../../../lib/sql/gave-up";
import { runGuarded } from "../../../lib/sql/batch-guard";
import { deadLetterEach, type Reporter } from "../../../lib/sql/queue-batch";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { gaveUp } from "../../../db/schema-core";

export {
  DEAD_LETTER_REASON,
  type GaveUpFact,
  type GaveUpWrites,
} from "../../../lib/sql/gave-up";

/**
 * The two writes every job that can give up makes to `gave_up` (Operator
 * Screens D6; register R-119): record that it gave up, and forget it once
 * a later try succeeds.
 *
 * **Here in `ops/gave-up`, not `lib/sql/`.** `lib/` is foundation and may
 * not import `src/db/` (`foundation-stays-foundation`), but a writer of a
 * concrete table has to import its schema from somewhere, so the
 * table-specific half of this (the writers, and `giveUpEach`'s
 * orchestration of them) lives in a floor unit of `ops`, the module that
 * owns `gave_up` and shows it on the Desk (design 261, B12). Any module may
 * import a floor unit. What stays genuinely table-agnostic (`GaveUpFact`,
 * the DLQ wiring shapes, `DEAD_LETTER_REASON`) stays in `lib/sql/gave-up.ts`,
 * and this file imports from there rather than the reverse.
 */

/**
 * A handle with any schema, or none: a clear is a statement for its
 * caller's batch, whichever module's handle builds it.
 */
type AnyD1Database = DrizzleD1Database<Record<string, unknown>>;

/**
 * The most of a failure's own message a row keeps. The Desk shows it as
 * the row's detail, and a message can quote what failed, so it is held to
 * a few lines whatever wrote it.
 */
export const MAX_RAW_ERROR_LENGTH = 500;

/**
A failure's message, no longer than `MAX_RAW_ERROR_LENGTH`.
*/
export function shortRawError(message: string): string {
  return message.slice(0, MAX_RAW_ERROR_LENGTH);
}

/**
 * Record a job as given up. A job already here is the same row (UNIQUE on
 * kind and subject): its tries add to what it had, its reason and raw
 * error become this failure's, and `first_failed_at` stays when it first
 * went wrong — so a sweep that re-drives a failure all day reads as one
 * row whose count climbs, not a row per hour.
 *
 * With `onlyIf`, neither the row nor its update is written unless the
 * condition holds as the statement runs. It is a select rather than
 * values for that reason: the condition sits inside the insert, with no
 * read before it to go stale. Drizzle names every column in the table's
 * order, so the select gives each one.
 */
export function gaveUpUpsert(
  db: DrizzleD1Database,
  fact: GaveUpFact,
  now = nowSeconds(),
  onlyIf: SQL = sql`1`,
) {
  const rawError =
    fact.rawError === undefined ? undefined : shortRawError(fact.rawError);
  // batch-unguarded -- it writes nothing only when the caller's `onlyIf`
  // says the job is no longer one to list, and then nothing is owed
  return db
    .insert(gaveUp)
    .select(
      sql`SELECT ${newUlid()}, ${fact.kind}, ${fact.subjectId}, ${fact.reason}, ${orSqlNull(rawError)}, ${fact.tries}, ${now}, ${now} WHERE ${onlyIf}`,
    )
    .onConflictDoUpdate({
      target: [gaveUp.kind, gaveUp.subjectId],
      set: {
        reason: fact.reason,
        rawError: orSqlNull(rawError),
        tries: sql`${gaveUp.tries} + ${fact.tries}`,
        lastFailedAt: now,
      },
    });
}

/**
 * Forget a job: a later try succeeded, or the operator dealt with it. A
 * job with no row is a no-op, so a success path can always say it.
 *
 * Or every job of the kind whose subject is in an id subquery: runs or
 * uploads, in the batch that deletes them and ahead of the deletes, so no
 * row on the Desk outlives what it names.
 */
export function gaveUpClear(
  db: AnyD1Database,
  kind: GaveUpKind,
  subject: string | SQLWrapper,
) {
  const which =
    typeof subject === "string"
      ? eq(gaveUp.subjectId, subject)
      : inArray(gaveUp.subjectId, subject);
  return clearOfKind(db, kind, which);
}

/**
The delete every clear below is: a kind's rows that `which` picks.
*/
function clearOfKind(db: AnyD1Database, kind: GaveUpKind, which: SQL) {
  // batch-unguarded -- forgetting a job that has no row deletes nothing,
  // by design: a success path, a sweep or a runner leaving says it whether
  // or not the job ever failed, and nothing in its batch reads the row
  return db.delete(gaveUp).where(and(eq(gaveUp.kind, kind), which));
}

/**
 * Forget every job of a kind whose subject starts with `prefix` — a
 * runner's own rows, when the subject begins with something of theirs
 * (R-142: a reminder's subject begins with the Strava athlete id, and a
 * runner who disconnects or leaves takes it with them). One statement, for
 * the caller's batch.
 *
 * A range rather than `LIKE`, so the `(kind, subject_id)` index answers it
 * and no character in the prefix is read as a wildcard: every subject that
 * starts with `prefix` sorts at or after it and before the prefix with its
 * last character moved one on. Subjects are ASCII (a reminder's is a query
 * string), so moving a character is moving a byte. An empty prefix is
 * refused: it would mean "every row of the kind", which this is not for.
 *
 * With `onlyIf`, only while that holds when the statement runs: a
 * disconnect that is not held to its connection clears the athlete's rows
 * only while the connection is still theirs (#1497).
 */
export function gaveUpClearPrefix(
  db: DrizzleD1Database,
  kind: GaveUpKind,
  prefix: string,
  onlyIf?: SQL,
) {
  const last = prefix.codePointAt(prefix.length - 1);
  if (last === undefined) {
    throw new RangeError("an empty prefix would clear every row of the kind");
  }
  const after = prefix.slice(0, -1) + String.fromCodePoint(last + 1);
  const startsWith = sql`${gaveUp.subjectId} >= ${prefix} AND ${gaveUp.subjectId} < ${after}`;
  // `and` drops an `onlyIf` that is not given.
  return clearOfKind(db, kind, and(startsWith, onlyIf) ?? startsWith);
}

/**
 * Forget every job of a kind whose row was first written before `cutoff`
 * (epoch seconds): for a kind whose subject holds something with a shelf
 * life (a reminder's subject names a Strava activity, which Strava's
 * API Policy §6.2 gives seven days). One statement, for the caller's
 * batch.
 *
 * By `first_failed_at`, not `last_failed_at` (R-142): the subject has been
 * held since the row was written, and a later failure of the same job (a
 * redelivered dead letter) moves only `last_failed_at`, so measuring from
 * that would keep the id past its week. The `(kind, subject_id)` index
 * answers it: a kind's rows here are only its dead letters.
 */
export function gaveUpClearBefore(
  db: DrizzleD1Database,
  kind: GaveUpKind,
  cutoff: number,
) {
  return clearOfKind(db, kind, lt(gaveUp.firstFailedAt, cutoff));
}

/**
 * `deadLetterEach`, for a queue whose jobs the Desk lists when they give
 * up: the job's own writes and its `gave_up` row land in one batch, so a
 * status marked `failed` is never a failure the Desk cannot see, and a row
 * on the Desk is never one whose status says otherwise.
 */
export function giveUpEach<Job>(
  batch: MessageBatch,
  schema: ZodType<Job>,
  handlers: GiveUpHandlers<Job>,
): Promise<void> {
  const { db, tries } = handlers;
  return deadLetterEach(batch, schema, {
    onJob: async (job) => {
      const owed = await handlers.onJob(job);
      if (owed === undefined) return;
      const fact = { ...owed.subject, reason: DEAD_LETTER_REASON, tries };
      // A job's writes may hold a `guarded()` statement: one that misses
      // means the job's row moved on between its read and this batch, so
      // nothing lands, the Desk's row included, and that is not an error.
      await runGuarded(db, [
        gaveUpUpsert(db, fact, nowSeconds(), owed.onlyIf),
        ...owed.writes,
      ]);
    },
    deadLettered: handlers.deadLettered,
    captureException: handlers.captureException,
  });
}

/**
 * `giveUpEach`, with its wiring given positionally rather than as an
 * object literal — every DLQ handler names the same five fields (`db`,
 * `tries`, `onJob`, `deadLettered`, `captureException`) and only `onJob`
 * and `deadLettered` actually vary per queue, so a caller passes those two
 * and nothing else is spelled out at the call site.
 */
export function dlqBatchHandler<Job>(
  batch: MessageBatch,
  schema: ZodType<Job>,
  deps: Reporter & { readonly db: DrizzleD1Database },
  tries: number,
  deadLettered: string,
  onJob: GiveUpHandlers<Job>["onJob"],
): Promise<void> {
  return giveUpEach(batch, schema, {
    db: deps.db,
    tries,
    onJob,
    deadLettered,
    captureException: deps.captureException,
  });
}
