/**
 * Ban mechanics (packet §4): content hidden everywhere, sessions revoked,
 * sign-in blocked. No appeal flow at MVP — the ban notice carries an email
 * address, and that is deliberate rather than unfinished.
 *
 * **A ban is one fact.** `banned_at IS NOT NULL` is the whole of it. A
 * boolean beside a date would be two facts that can disagree, and the one
 * that disagrees silently is the one that decides whether somebody can
 * sign in.
 *
 * **The three effects are not interchangeable, and all three are needed.**
 * Hiding content without revoking sessions leaves the banned account
 * posting; revoking sessions without blocking sign-in means they are back
 * in a page refresh later. The test asserts all three, because any two of
 * them looks like it works.
 */
import { eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { session } from "../../../db/schema-auth";
import {
  moderationActions,
  notifications,
  userProfiles,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../../env";
import { runnerCacheTag, type PurgeTags } from "../../../lib/cache-tags";
import { ControlRefusal } from "../../../lib/control-refusal";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import type { BuiltEmailMessage } from "../../ops/outbox";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { closureEmailKey, emailDebt } from "../../email";
import { followRowsNaming } from "../../notifications";

import { closureRuleOf, type ClosureRule } from "../rules";
import { moderationActionInsert, moderationActionInsertWhere } from "../rules";
import { reporterNotices } from "../notices";
import { Uncounted } from "../../ops/limits";

function db() {
  return coreDb();
}

export interface BanInput {
  userId: string;
  reason: string;
  /**
  The rule it breaks, or suspected CSAM, which names none (C8, D-145).
  */
  rule: ClosureRule;
  bannedBy: string;
  /**
   * When the page that showed the account open was loaded (#1286): the
   * close lands only while the account is open and nothing has been
   * decided on it since. Absent, the close is held to nothing beyond the
   * account being open.
   */
  seenAt?: number | undefined;
}

/**
 * The close's condition, for its upsert's conflict path: open, and no
 * close or reopen recorded on the account since the page was loaded. A
 * reopen leaves the account open again, so `banned_at IS NULL` alone
 * would let a late duplicate of an earlier close through. A seek on the
 * `moderation_actions_subject` index.
 */
function openSince(userId: string, seenAt: number | undefined): SQL {
  const open = sql`${userProfiles.bannedAt} IS NULL`;
  return seenAt === undefined
    ? open
    : sql`${open} AND NOT EXISTS (SELECT 1 FROM ${moderationActions} WHERE ${moderationActions.subjectType} = 'profile' AND ${moderationActions.subjectId} = ${userId} AND ${moderationActions.action} IN ('ban', 'unban') AND ${moderationActions.createdAt} >= ${seenAt})`;
}

/**
Why a close wrote nothing: the account is not as the page showed it.
*/
const ACCOUNT_CHANGED = "This account changed since the page loaded.";

/**
 * Bans a user and drops every session they hold.
 *
 * **One batch**, and this is the case the rule exists for: the ban and the
 * session revocation are a claim plus the thing that enforces it. A gap
 * between them is a banned account with live sessions, which is precisely
 * the state a ban is supposed to make impossible.
 *
 * **Held to the open account the page showed** (#1286): the profile's
 * upsert is guarded on `openSince`, so a second click, or a late duplicate
 * after a Reopen, writes nothing at all — no session dropped, no email
 * owed, no deletion scheduled, no purge. So does a miss of any guard
 * `also` adds (an age closure's, #1377). Either is refused in the
 * operator's words, which Close account's band says (owner, 2026-11-30),
 * rather than reading "Account closed." over a close that wrote nothing.
 * `settle` runs only after a close that landed: the fast path for what
 * `also` owed in its batch.
 */
export async function banUser(
  input: BanInput,
  purge: PurgeTags,
  also: (database: ReturnType<typeof db>) => BatchItem<"sqlite">[] = () => [],
  settle?: () => Promise<void>,
  // The closure's time: its email's key and generation name it (#1417).
  bannedAt = nowSeconds(),
): Promise<void> {
  // The runner's reporters are told it went (C8, D-132), read before the
  // batch — unless it is suspected CSAM, which tells nobody (D-70). An
  // age closure tells them too (owner, 2026-11-27).
  const told =
    input.rule === "suspected_csam"
      ? []
      : await reporterNotices(
          primaryCoreDb(),
          "profile",
          input.userId,
          "removed",
        );
  // The follow rows on others' bells that name them go with the ban: the
  // handle is out of everyone's sight from now on.
  const profile = await firstRowWhere(
    primaryCoreDb(),
    userProfiles,
    eq(userProfiles.userId, input.userId),
  );
  const ringsNaming = followRowsNaming(
    primaryCoreDb(),
    input.userId,
    profile?.username ?? undefined,
  );
  // An upsert: the ban is the profile row's, inserted or updated, and
  // only while the account is as the page showed it.
  const profileBan = primaryCoreDb()
    .insert(userProfiles)
    .values({
      userId: input.userId,
      bannedAt,
      banReason: input.reason,
    })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: { bannedAt, banReason: input.reason },
      setWhere: openSince(input.userId, input.seenAt),
    });
  const written = await runGuarded(primaryCoreDb(), [
    ...guarded(primaryCoreDb(), profileBan, "still-open"),
    // Deleting rather than expiring: an expired session is still a row
    // Better Auth has to be trusted to reject, and a deleted one cannot be
    // got wrong by anybody.
    // batch-unguarded -- a runner signed in nowhere has no session to delete,
    // and the ban before it stands either way
    primaryCoreDb().delete(session).where(eq(session.userId, input.userId)),
    moderationActionInsert(primaryCoreDb(), {
      actorId: input.bannedBy,
      action: "ban",
      subjectType: "profile",
      subjectId: input.userId,
      subjectOwnerId: input.userId,
      reason: input.reason,
    }),
    // batch-unguarded -- no bell names a runner nobody was followed by, and
    // nothing after this reads one
    primaryCoreDb().delete(notifications).where(ringsNaming),
    ...also(primaryCoreDb()),
    ...told,
  ]);
  if (!written.ok) throw new ControlRefusal(ACCOUNT_CHANGED);
  // Design 163: everything the runner had on the open web carries their
  // tag, so one purge takes it all down, never one per kit.
  purge([runnerCacheTag(input.userId)]);
  await settle?.();
}

/**
 * The ban's email (round 27 #15, "Email ban"), as an outbox message: the
 * server function owes it through `ops` and hands `banUser` its insert
 * (`also`), so it lands in the ban's batch. Safety cannot reach `ops`
 * itself — `ops` imports safety.
 *
 * **Keyed by the closure** (#1417): the runner and `bannedAt`, the time
 * `banUser` writes, and the closure is the email's generation, which the
 * send checks. One key per runner let a later closure's email take over
 * an earlier one's unsent row and keep its words, so a drain could send
 * the first closure's notice under the second. A second click on Close
 * account writes no second closure (#1286), so it owes no second email.
 */
export function banEmail(
  input: BanInput,
  bannedAt: number,
): BuiltEmailMessage<"email"> {
  // The rule it broke, unless suspected CSAM, whose email names no rule
  // and no reason either (C8; owner, 2026-10-24).
  const rule = closureRuleOf(input.rule);
  return emailDebt(
    new Uncounted("operator"),
    {
      to: { userId: input.userId },
      template: {
        kind: "account_closed",
        reason: input.reason,
        rule,
        ...(rule === undefined && { namesNoReason: true as const }),
      },
    },
    closureEmailKey(input.userId, bannedAt),
  );
}

/**
 * "Still banned", as a row the reopen email's insert reads when the batch
 * runs (`outboxInsertWhere`'s `from`): the profile, while `banned_at` is
 * set.
 */
interface StillBanned {
  readonly table: SQLiteTable;
  readonly where: SQL;
}

/**
 * The reopen email (D-89), as the lift's caller owes and sends it: `owe`
 * is its outbox insert, conditioned on `stillBanned`, and `settle` is the
 * fast path. Safety cannot reach `ops` (`ops` imports safety), so the
 * server function hands both in, as `banUser`'s `also` is handed in.
 */
export interface Reopening {
  readonly owe: (
    database: ReturnType<typeof db>,
    stillBanned: StillBanned,
  ) => BatchItem<"sqlite">;
  readonly settle: () => Promise<void>;
}

/**
 * What a Reopen does about a deletion (round 64 #372–373; owner,
 * 2026-11-27), handed in by the server function because safety cannot
 * reach account: `heldBy`, a deletion that keeps the account closed — one
 * the runner chose, or a purge under way — and `writes`, what a reopen
 * also undoes (an age closure's deletion, a deletion link), in the lift's
 * batch and on its condition.
 */
export interface ReopenDeletion {
  readonly heldBy: SQL;
  readonly writes: (
    database: ReturnType<typeof db>,
    stillBanned: StillBanned,
  ) => BatchItem<"sqlite">[];
}

/**
 * Lifts a ban. No appeal flow exists (packet §4), so the only caller is a
 * person who decided directly — but the path has to exist, because a ban
 * applied by mistake with no way back is worse than no ban mechanism.
 *
 * Sessions are not restored, and could not be: they were deleted. The user
 * signs in again, which is the correct outcome.
 *
 * **Only a real reopen owes the email** (review of PR #142). A second
 * press of Reopen — a slow connection, a stale tab — lifts nothing, and
 * must send nothing: the first email may already be out, its outbox row
 * gone, and an unconditional insert would owe a second. So the email's
 * insert runs **before** the lift in the same batch, owed only while
 * `banned_at` is still set, and the fast path runs only when the lift
 * found a ban to lift. Two presses racing each other are ordered by D1:
 * the second batch finds the ban already gone.
 *
 * **A deletion can hold it** (`deletion.heldBy`): then nothing lifts, and
 * nothing is recorded, owed or undone. `isReopened` says which.
 */
export async function unbanUser(
  userId: string,
  unbannedBy: string,
  options?: {
    readonly reopening?: Reopening | undefined;
    readonly deletion?: ReopenDeletion | undefined;
    /**
     * The closure the page showed, by its time (#1346): a closure made
     * since is a different time, and is not lifted.
     */
    readonly seenBannedAt?: number | undefined;
  },
): Promise<{ readonly isReopened: boolean }> {
  const reopening = options?.reopening;
  const deletion = options?.deletion;
  // This runner, while still banned and nothing holds it: what the lift
  // changes, and what every statement ahead of it in the batch reads.
  const seen = options?.seenBannedAt;
  const banned =
    seen === undefined
      ? sql`${userProfiles.userId} = ${userId} AND ${userProfiles.bannedAt} IS NOT NULL`
      : sql`${userProfiles.userId} = ${userId} AND ${userProfiles.bannedAt} = ${seen}`;
  const stillBanned: StillBanned = {
    table: userProfiles,
    where:
      deletion === undefined
        ? banned
        : sql`${banned} AND NOT ${deletion.heldBy}`,
  };
  // batch-unguarded -- the lift goes last, and every statement ahead of it
  // reads the same `stillBanned` for itself: a second press finds no ban, so it
  // lifts nothing, records nothing and owes nothing, and `recorded` says which
  const lift = db()
    .update(userProfiles)
    // orSqlNull, not `undefined`. Drizzle DROPS an undefined set-value, so
    // the plain version of this silently did nothing at all — the row kept
    // its banned_at and the user stayed banned, with no error anywhere.
    // This is the exact failure lib/sql/sql-null.ts was written to prevent, and
    // it still got written once before the docblock was taken seriously.
    .set({ bannedAt: orSqlNull(undefined), banReason: orSqlNull(undefined) })
    .where(stillBanned.where);
  // The lift is recorded beside the ban it undoes, and only where there
  // is one: ahead of the lift, while `banned_at` is still set, so a
  // Reopen of an account that is not closed records nothing (an `unban`
  // row is a decision on the account, and clears its flag). First in the
  // batch, so whether it was written says whether the lift happened.
  const record = moderationActionInsertWhere(
    db(),
    {
      actorId: unbannedBy,
      action: "unban",
      subjectType: "profile",
      subjectId: userId,
      subjectOwnerId: userId,
      reason: "Reopened from the Desk",
    },
    sql`EXISTS (SELECT 1 FROM ${stillBanned.table} WHERE ${stillBanned.where})`,
  ).returning({ id: moderationActions.id });
  const [recorded] = await db().batch([
    record,
    ...(reopening === undefined ? [] : [reopening.owe(db(), stillBanned)]),
    ...(deletion?.writes(db(), stillBanned) ?? []),
    lift,
  ]);
  const isReopened = recorded.length > 0;
  if (isReopened) await reopening?.settle();
  return { isReopened };
}

/**
 * Reopen's answer to the Desk (#1285): a lift that did not land is
 * refused with the band's "This changed since the page loaded.", never
 * read as done. The page offers Reopen only where it can work, so a miss
 * is always something since the load: a purge started, the runner
 * confirmed their deletion, or a Reopen or a new closure.
 */
export function deskReopenAnswer(outcome: { readonly isReopened: boolean }): {
  readonly banned: false;
} {
  if (!outcome.isReopened) throw changedSinceLoaded();
  return { banned: false };
}

/**
 * D-89's email (round 28 #8; round 29 #7): "We reopened @maya_runs.",
 * owed in the lift's batch like the ban's (task 126 wrote the template).
 * Keyed by the runner, so a second press replaces the debt. A runner
 * closed before they picked a handle has none to name, and the email
 * says the account instead, and that there is no username to keep
 * (`hasUsername`, owner, 2026-12-24).
 */
export function reopenEmail(
  userId: string,
  handle: string | undefined,
): BuiltEmailMessage<"email"> {
  return emailDebt(
    new Uncounted("operator"),
    {
      to: { userId },
      template:
        handle === undefined
          ? { kind: "account_reopened", hasUsername: false }
          : { kind: "account_reopened", handle },
    },
    { dedupeKey: `account_reopened:${userId}` },
  );
}

/**
 * The reopen email for this runner, naming the handle they hold now.
 */
export async function reopenEmailFor(
  userId: string,
): Promise<BuiltEmailMessage<"email">> {
  const row = await firstRowWhere(
    db(),
    userProfiles,
    eq(userProfiles.userId, userId),
  );
  return reopenEmail(userId, row?.username ?? undefined);
}

export interface BanState {
  banned: boolean;
  reason: string | undefined;
  /**
  When, in epoch seconds — D4 dates the notice ("closed it on 16 September").
  */
  bannedAt: number | undefined;
}

/**
 * Whether this user is banned, and why.
 *
 * A user with no profile row is **not** banned. That is the right default:
 * the row is created during onboarding, so a brand-new account has none,
 * and failing closed here would lock out every first-time signup.
 *
 * `reader` is the handle it reads through: the request's, by default, and
 * the primary for the sign-in gate (`banGate`), which must not let a
 * lagging replica open a session for a runner just banned.
 */
export async function banStateOf(
  userId: string,
  reader: ReturnType<typeof db> = db(),
): Promise<BanState> {
  // The full row, not just the two ban columns: `userId` is the primary
  // key, so this is one row read whichever way it is written, and
  // `firstRowWhere` is the shared primary-key lookup the rest of this
  // module already leans on (see `lib/sql/keyed-read.ts`).
  const row = await firstRowWhere(
    reader,
    userProfiles,
    eq(userProfiles.userId, userId),
  );

  // `typeof !== "number"` rather than a null comparison: it covers both
  // "no profile row yet" and "row with no ban" in one test, and the repo
  // forbids the null literal (unicorn/no-null).
  if (typeof row?.bannedAt !== "number") {
    return { banned: false, reason: undefined, bannedAt: undefined };
  }
  return {
    banned: true,
    reason: row.banReason ?? undefined,
    bannedAt: row.bannedAt,
  };
}
