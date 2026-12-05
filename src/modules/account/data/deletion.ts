/**
 * Deleting an account (task 126, ACC-9; round 27 #14): the request, the
 * week in which the runner can keep it, and what each page says about it.
 * The purge that ends the week is `./purge.ts`.
 *
 * **At request, one batch**: the claim in `account_deletions`, every
 * session gone, and the "delete scheduled" email owed (law 8c) while the
 * runner's count of them is within `DELETION_NOTICES_PER_DAY`. Nothing
 * about the runner's entries is written: they leave the feed, profiles,
 * search and the Call through safety's one visibility rule, which reads
 * the claim — so keeping the account brings everything back exactly as
 * it was. Strava is disconnected straight after, through runs'
 * `disconnectStrava` (seam 5); the purge repeats it for a connection
 * that outlived a failure here.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { session } from "../../../db/schema-auth";
import { accountDeletions } from "../../../db/schema-core";
import {
  env,
  primaryCoreDb,
  waitUntil,
  type PrimaryCoreDb,
} from "../../../env";
import { runnerCacheTag, type PurgeTags } from "../../../lib/cache-tags";
import { DELETION_GRACE_S } from "../../../lib/contracts";
import { homeZoneOf, proseDayLabel } from "../../../lib/dates";
import type { ViewerZone } from "../../../lib/dates";
import { heldDelete } from "../../../lib/sql/held-delete";
import { firstRowWhere, hasRowWhere } from "../../../lib/sql/keyed-read";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { nowSeconds } from "../../../lib/now";
import { emailDebt } from "../../email";
import { countLimit, limitAllowed, limitClaimOf } from "../../ops/limits";
import { viewerZone } from "../../notifications";
import { outboxInsertWhere, oweOutbox } from "../../ops/outbox";
import { keyRow, keyedTarget } from "../../ops/create-keys";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { purgePublicPagesFor } from "../../ops/public-web";
import { captureException } from "../../ops/sentry";
import { settleOwedEmail } from "../../ops/owed-email";
import { disconnectStrava } from "../../runs";
import { ownAccountView } from "./account-view";
import type { OwedMail, PasswordCheck } from "../verification";

type Db = ReturnType<typeof drizzle>;

/**
 * How recent a Google sign-in must be to stand in for a password (round
 * 27 #14: "Google-only: the field is replaced by 'Continue with Google'
 * to re-authenticate").
 */
export const FRESH_SIGN_IN_S = 10 * 60;

export type DeletionResult =
  | { readonly status: "scheduled"; readonly purgeAfter: number }
  | { readonly status: "wrong-password" }
  | { readonly status: "password-limited"; readonly until: number }
  | { readonly status: "reauth" };

export interface DeletionRequest {
  readonly userId: string;
  /**
  What the sheet's field held — absent for an account with no password.
  */
  readonly currentPassword: string | undefined;
  /**
   * Whether it is this account's password, within the limit on tries —
   * `auth`'s `checkCurrentPassword`, wired by the server function.
   */
  readonly checkPassword: (password: string) => Promise<PasswordCheck>;
  /**
  When this request's session was made, in epoch seconds.
  */
  readonly signedInAt: number;
  /**
   * The sheet's press (law 8b, design 325): minted when the sheet opens,
   * resent by every retry of it.
   */
  readonly idempotencyKey: string;
}

export interface DeletionEffects extends OwedMail {
  /**
  Runs' `disconnectStrava`, bound to the queue: the grant revoked (seam 5).
  */
  readonly disconnectStrava: (userId: string) => Promise<void>;
  /**
   * `ops`' edge purge (design 163): a runner leaving is gone from the open
   * web at once, as from everywhere else. Counted against that runner's
   * own share of the purge allowance (`purgePublicPagesFor`).
   */
  readonly purgeFor: (userId: string) => PurgeTags;
}

/**
 * The platform's side of a request: the Worker kept alive for the email,
 * sent through the outbox's fast path, and Strava disconnected through
 * runs' own primitive.
 */
export function deletionEffectsFromEnv(): DeletionEffects {
  return {
    keepAlive: waitUntil,
    report: captureException,
    settle: settleOwedEmail,
    disconnectStrava: (userId) =>
      disconnectStrava(
        primaryCoreDb(),
        env.IMPORTS_QUEUE,
        userId,
        captureException,
      ),
    purgeFor: purgePublicPagesFor,
  };
}

/**
 * The day a deletion lands, as the email and both pages of the week say
 * it: on the runner's home zone (R-96 (3); owner 2026-11-05, round 46
 * 107b), UTC while that zone is owed. A day alone, so no UTC mark. The
 * delete sheet says its day the same way.
 */
export function deletionDay(epochSeconds: number, viewer: ViewerZone): string {
  return proseDayLabel(epochSeconds, viewer.homeZone);
}

/**
 * The proof a deletion needs: the current password, or — for an account
 * made with Google, which has none — a Google sign-in within the last ten
 * minutes. `undefined` when it is proved.
 */
async function refusal(
  db: Db,
  request: DeletionRequest,
  now: number,
): Promise<Exclude<DeletionResult, { status: "scheduled" }> | undefined> {
  const { hasPassword } = await ownAccountView(db, request.userId);
  if (!hasPassword) {
    const age = now - request.signedInAt;
    return age <= FRESH_SIGN_IN_S ? undefined : { status: "reauth" };
  }
  const check = await request.checkPassword(request.currentPassword ?? "");
  if (check.status === "own") return undefined;
  return check.status === "wrong"
    ? { status: "wrong-password" }
    : { status: "password-limited", until: check.until };
}

/**
 * A repeat of a deletion press, which writes nothing: the date its key
 * names while the runner's pending request still has it, or refused when
 * it was kept since. A key the batch found and this read does not (its
 * account went in between) is refused too.
 */
async function repeatedRequest(
  db: Db,
  userId: string,
  keptDate: string | undefined,
): Promise<DeletionResult> {
  const pending = await pendingDeletionOf(db, userId);
  // The key names the date as text; no key reads as NaN, which no date is.
  const purgeAfter = Number(keptDate);
  if (pending?.purgeAfter !== purgeAfter) throw changedSinceLoaded();
  return { status: "scheduled", purgeAfter };
}

/**
 * Ask for the account to be deleted. A second request keeps the first
 * one's date: the claim is written once, and the email says the date the
 * claim holds. Each request counts one "delete scheduled" email; past
 * `DELETION_NOTICES_PER_DAY` the deletion is scheduled all the same and
 * no email is owed or sent.
 *
 * **A repeat of a press** (#1409, design 325), after its password is
 * proved again, answers the date its key kept while the request still has
 * it, and writes nothing. Once that request was kept (or kept and asked
 * for again, a new week) it is refused (`changedSinceLoaded`): a late copy
 * of the press never schedules the deletion of an account kept since.
 */
export async function requestAccountDeletion(
  db: PrimaryCoreDb,
  request: DeletionRequest,
  effects: DeletionEffects,
  now = nowSeconds(),
): Promise<DeletionResult> {
  const refused = await refusal(db, request, now);
  if (refused !== undefined) return refused;
  const { userId } = request;
  const keyed = {
    userId,
    kind: "deletion",
    key: request.idempotencyKey,
  } as const;
  const answered = await keyedTarget(db, keyed);
  if (answered !== undefined) return repeatedRequest(db, userId, answered);
  const existing = await pendingDeletionOf(db, userId);
  const purgeAfter = existing?.purgeAfter ?? now + DELETION_GRACE_S;
  const day = deletionDay(purgeAfter, await viewerZone(db, userId));
  const debt = oweOutbox(
    emailDebt(
      { to: { userId }, template: { kind: "deletion_scheduled", day } },
      {
        dedupeKey: `deletion_scheduled:${userId}:${String(purgeAfter)}`,
        // The request this email names (design 314): kept, then asked
        // again, and the row's date is another, so this one goes unsent.
        generation: purgeAfter,
      },
    ),
  );
  const mine = eq(accountDeletions.userId, userId);
  const askedFor = { targetId: String(purgeAfter), while: sql`1` };
  const made = await runGuarded(db, [
    // batch-unguarded -- a runner who already asked keeps that row and its
    // date, read above; what follows is owed again under the same key
    db
      .insert(accountDeletions)
      .values({ userId, requestedAt: now, purgeAfter })
      // Untargeted: the primary key is the table's only unique constraint,
      // so the one conflict there can be is this runner's earlier claim.
      .onConflictDoNothing(),
    // "You're signed out on every device" — deleted rather than expired,
    // as a ban does: a deleted session cannot be got wrong by anybody.
    // batch-unguarded -- a runner with no session left has none to delete, and
    // the claim before it does not read them
    db.delete(session).where(eq(session.userId, userId)),
    countLimit(db, "deletion-notice", userId, now),
    // Owed beside the claim, only while the count just made allows it.
    outboxInsertWhere(
      db,
      debt,
      {
        table: accountDeletions,
        where: sql`${mine} AND ${limitAllowed("deletion-notice", userId)}`,
      },
      now,
    ),
    // The press's key, naming the date it asked for: a copy of it racing
    // past the read above misses here, and the whole batch with it.
    ...guarded(db, keyRow(db, { ...keyed, ...askedFor }), "deletion-key"),
  ]);
  if (!made.ok) {
    return repeatedRequest(db, userId, await keyedTarget(db, keyed));
  }
  // The fast path sends from the debt in hand, so the count's verdict
  // decides it as well as the row.
  if (limitClaimOf("deletion-notice", made.results[2]).isAllowed) {
    effects.keepAlive(effects.settle(db, debt, effects.report));
  }
  // Everything public of the runner's carries their tag: one purge.
  effects.purgeFor(userId)([runnerCacheTag(userId)]);
  // Secondary to the request (law 5): a failure here is reported, and the
  // purge disconnects whatever is still connected.
  try {
    await effects.disconnectStrava(userId);
  } catch (error) {
    effects.report(error, { surface: "account-deletion-strava", userId });
  }
  return { status: "scheduled", purgeAfter };
}

/**
The runner's pending deletion, if they have one.
*/
export async function pendingDeletionOf(
  db: Db,
  userId: string,
): Promise<{ purgeAfter: number } | undefined> {
  const row = await firstRowWhere(
    db,
    accountDeletions,
    eq(accountDeletions.userId, userId),
  );
  return row === undefined ? undefined : { purgeAfter: row.purgeAfter };
}

export type KeepResult = "kept" | "too-late";

/**
 * "Keep my account": the claim deleted, and with it every hide — but only
 * while the purge has not started (law 2: once claimed, the purge owns
 * it), and only the runner's own (#1378). An age closure's deletion, or
 * the runner's own once the Desk closed them for age (`closedUnder18At`),
 * is the Desk's: a Keep the runner sent before the closure, landing after
 * it, leaves it and reads `too-late`. No claim at all is kept already.
 */
export async function keepAccount(
  db: Db,
  userId: string,
  shownPurgeAfter: number,
): Promise<KeepResult> {
  const mine = eq(accountDeletions.userId, userId);
  // The request the page showed, by the day it ends (#1408): a runner who
  // kept it and asked again has a new week, which a late Keep leaves.
  const asShown = and(mine, eq(accountDeletions.purgeAfter, shownPurgeAfter));
  const theirsToKeep = and(
    asShown,
    isNull(accountDeletions.purgeStartedAt),
    eq(accountDeletions.cause, "asked"),
    isNull(accountDeletions.closedUnder18At),
  );
  const kept = await heldDelete(db, accountDeletions, {
    asShown: theirsToKeep,
    stands: mine,
  });
  if (kept !== "changed") return "kept";
  // A claim still there: the one shown, which the purge started on or the
  // Desk's age closure holds (`too-late`), or one asked for since.
  if (
    await hasRowWhere(db, accountDeletions, accountDeletions.userId, asShown)
  ) {
    return "too-late";
  }
  throw changedSinceLoaded();
}

/**
 * What `/account/leaving` shows (round 27 #14): "Keep your account?" to a
 * runner signed in inside the week; "Your account goes on …" to the one
 * who just asked, now signed out, with the date the request answered; and
 * nothing to anyone else.
 */
export type LeavingView =
  | { readonly state: "ask"; readonly day: string; readonly purgeAfter: number }
  | { readonly state: "scheduled"; readonly day: string }
  | { readonly state: "none" };

export async function leavingView(
  db: Db,
  userId: string | undefined,
  { on, zone }: { on?: number | undefined; zone?: string | undefined },
): Promise<LeavingView> {
  if (userId !== undefined) {
    const pending = await pendingDeletionOf(db, userId);
    return pending === undefined
      ? { state: "none" }
      : {
          state: "ask",
          day: deletionDay(pending.purgeAfter, await viewerZone(db, userId)),
          purgeAfter: pending.purgeAfter,
        };
  }
  // Signed out: the zone the request's redirect carried (see
  // `leavingSearch`), checked here as a stored one would be.
  return on === undefined
    ? { state: "none" }
    : { state: "scheduled", day: deletionDay(on, homeZoneOf(zone)) };
}
