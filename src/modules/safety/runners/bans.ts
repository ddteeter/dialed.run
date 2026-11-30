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
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import type { OutboxMessageOf } from "../../../lib/sql/outbox";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { nowSeconds } from "../../../lib/now";
import { emailDebt } from "../../email";
import { followRowsNaming } from "../../notifications";

import { closureRuleOf, type ClosureRule } from "../rules";
import { moderationActionInsert, moderationActionInsertWhere } from "../rules";
import { reporterNotices } from "../notices";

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
}

/**
 * Bans a user and drops every session they hold.
 *
 * **One batch**, and this is the case the rule exists for: the ban and the
 * session revocation are a claim plus the thing that enforces it. A gap
 * between them is a banned account with live sessions, which is precisely
 * the state a ban is supposed to make impossible.
 *
 * Idempotent — banning someone already banned rewrites the same row rather
 * than failing. A moderator clicking twice on a slow connection should not
 * see an error about the thing they wanted to happen.
 */
export async function banUser(
  input: BanInput,
  purge: PurgeTags,
  also: (database: ReturnType<typeof db>) => BatchItem<"sqlite">[] = () => [],
): Promise<void> {
  const bannedAt = nowSeconds();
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
  await primaryCoreDb().batch([
    // An upsert: the ban is the profile row's, inserted or updated.
    primaryCoreDb()
      .insert(userProfiles)
      .values({
        userId: input.userId,
        bannedAt,
        banReason: input.reason,
      })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { bannedAt, banReason: input.reason },
      }),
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
  // Design 163: everything the runner had on the open web carries their
  // tag, so one purge takes it all down, never one per kit.
  purge([runnerCacheTag(input.userId)]);
}

/**
 * The ban's email (round 27 #15, "Email ban"), as an outbox message: the
 * server function owes it through `ops` and hands `banUser` its insert
 * (`also`), so it lands in the ban's batch. Safety cannot reach `ops`
 * itself — `ops` imports safety. Keyed by the runner, so a second click
 * on Close account replaces the debt rather than sending twice.
 */
export function banEmail(input: BanInput): OutboxMessageOf<"email"> {
  // The rule it broke, unless suspected CSAM, whose email names no rule
  // and no reason either (C8; owner, 2026-10-24).
  const rule = closureRuleOf(input.rule);
  return emailDebt(
    {
      to: { userId: input.userId },
      template: {
        kind: "account_closed",
        reason: input.reason,
        rule,
        ...(rule === undefined && { namesNoReason: true as const }),
      },
    },
    { dedupeKey: `account_closed:${input.userId}` },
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
  },
): Promise<{ readonly isReopened: boolean }> {
  const reopening = options?.reopening;
  const deletion = options?.deletion;
  // This runner, while still banned and nothing holds it: what the lift
  // changes, and what every statement ahead of it in the batch reads.
  const banned = sql`${userProfiles.userId} = ${userId} AND ${userProfiles.bannedAt} IS NOT NULL`;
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
 * D-89's email (round 28 #8; round 29 #7): "We reopened @maya_runs.",
 * owed in the lift's batch like the ban's (task 126 wrote the template).
 * Keyed by the runner, so a second press replaces the debt. A runner
 * closed before they picked a handle has none to name, and the email
 * says the account instead.
 */
export function reopenEmail(
  userId: string,
  handle: string | undefined,
): OutboxMessageOf<"email"> {
  return emailDebt(
    {
      to: { userId },
      template:
        handle === undefined
          ? { kind: "account_reopened" }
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
): Promise<OutboxMessageOf<"email">> {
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
