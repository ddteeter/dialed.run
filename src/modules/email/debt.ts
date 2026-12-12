import type { OwedEmail } from "../../lib/contracts/email-table";
import type { ReminderEmailRef } from "../../lib/sql/outbox";
import { BuiltEmailMessage, type EmailReceipt } from "../ops/outbox";

/**
 * An email owed, as an outbox message (law 8c): pass it to ops'
 * `oweOutbox`, put `outboxInsert` in the same `db.batch()` as the event it
 * tells someone about, and — unless it is held back — `settleOutbox` it
 * afterwards as the fast path. The drain retries whatever that misses.
 *
 * `dedupeKey` names "the same email": a second debt with it is the same
 * outbox row rather than a second send (a reminder per runner per day,
 * say). It takes the row over — its id and when it is due — and the
 * first debt's payload stays.
 * To hold it back, pass `notBefore` to `oweOutbox` alongside it.
 * `reminder` marks a Strava reminder's email (design 140), checked and
 * marked when it is sent. `generation` names the state the email was owed
 * for, where its kind's check needs one (design 314): a deletion's
 * `purge_after`.
 *
 * It owes only what the email table lets be owed (`OwedEmail`): no
 * operator's mail, no live link, and no field its handler fills at the
 * send. A debt takes an email's message only as a `BuiltEmailMessage`,
 * which this and `operatorEmailMessage` return. `receipt` is what bounds
 * it, as the email table's row says (`countedBy`).
 */
export function emailDebt<E extends OwedEmail>(
  receipt: EmailReceipt<E["template"]["kind"]>,
  payload: E,
  options: Readonly<{
    dedupeKey: string;
    reminder?: ReminderEmailRef;
    generation?: number;
  }>,
): BuiltEmailMessage<"email"> {
  return BuiltEmailMessage.owed(receipt, {
    dedupeKey: options.dedupeKey,
    email: payload,
    ...(options.reminder !== undefined && { reminder: options.reminder }),
    ...(options.generation !== undefined && {
      generation: options.generation,
    }),
  });
}

/**
 * A closure email's key and generation (#1417): the runner, and the
 * closure by its `banned_at`. The ban's email and the age closure's share
 * it, so a closure owes one of the two.
 */
export function closureEmailKey(
  userId: string,
  bannedAt: number,
): { readonly dedupeKey: string; readonly generation: number } {
  return {
    dedupeKey: `account_closed:${userId}:${String(bannedAt)}`,
    generation: bannedAt,
  };
}
