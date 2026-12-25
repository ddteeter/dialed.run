/**
 * Deleting a closed account (design 289; round 64 #372–374). A closed
 * account can't sign in, so the Desk offers it a link instead: emailed to
 * the account's own address, single use, for 7 days, and spent with no
 * session. Spending it schedules the purge a week on, as a runner's own
 * request does (`./deletion.ts`); signing in stays closed. An "Under 18"
 * closure schedules the deletion itself, with no link.
 *
 * **The link is an `email_verifications` row** (`purpose = 'delete'`):
 * a random secret, only its hash stored, one per account, so a second
 * cannot be sent while one is live and Reopen withdraws it by deleting
 * the row. Opening it reads and writes nothing; only the page's button
 * spends it (law 2, claim then work).
 *
 * **Who scheduled it is `account_deletions.cause`**: `asked` when the
 * runner used the link (or asked before they were closed), `under_18`
 * when the Desk closed the account for age. Reopen cancels the second
 * and never the first.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { user } from "../../../db/schema-auth";
import {
  accountDeletions,
  emailVerifications,
  userProfiles,
} from "../../../db/schema-core";
import { DELETION_GRACE_S, DELETION_LINK_TTL_S } from "../../../lib/contracts";
import type { ViewerZone } from "../../../lib/dates";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { firstColumnWhere, firstRowWhere } from "../../../lib/sql/keyed-read";
import { rowWhere } from "../../../lib/sql/row-where";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import {
  closureEmailKey,
  deliverEmail,
  emailDebt,
  type EmailDeps,
} from "../../email";
import { homeZoneOnly, viewerZone } from "../../notifications";
import {
  stravaDisconnectionOf,
  type StravaDisconnection,
} from "../../runs/strava";
import {
  outboxInsertWhere,
  oweOutbox,
  type BuiltEmailMessage,
} from "../../ops/outbox";
import {
  changeLinkWithdrawal,
  claimFreshEmailLink,
  emailLinkSpend,
  markLinkSent,
  readEmailLink,
  withdrawClaimedLink,
  type ReadLink,
} from "../verification";
import {
  deletionDay,
  pendingDeletionOf,
  type DeletionEffects,
} from "./deletion";
import { Uncounted } from "../../ops/limits";

type Db = ReturnType<typeof drizzle>;

const DELETE = ["delete"] as const;

/**
The page the deletion link opens.
*/
export function deletionLinkUrl(origin: string, token: string): string {
  return `${origin}/account/deletion?${new URLSearchParams({ token }).toString()}`;
}

interface ClosedAccount {
  readonly email: string;
  readonly handle: string | undefined;
  /**
  When it was closed: a send must match the closure the Desk showed (#1406).
  */
  readonly bannedAt: number;
}

/**
 * The account, while it is closed: its own address, its handle, if it
 * has one, and when it was closed. Anything else — open, or gone — is
 * `undefined`.
 */
async function closedAccountOf(
  db: Db,
  userId: string,
): Promise<ClosedAccount | undefined> {
  const [email, profile] = await Promise.all([
    firstColumnWhere(db, user, user.email, eq(user.id, userId)),
    firstRowWhere(db, userProfiles, eq(userProfiles.userId, userId)),
  ]);
  return email === undefined || typeof profile?.bannedAt !== "number"
    ? undefined
    : {
        email,
        handle: profile.username ?? undefined,
        bannedAt: profile.bannedAt,
      };
}

export interface SendResult {
  readonly status: "sent";
  readonly expiresAt: number;
}

/**
 * The Desk's "Send deletion link" (round 64 #372): for a closed account
 * with no deletion scheduled and no link live, a fresh link to its own
 * address. `db` is the primary's: this read authorises the write.
 *
 * **Held to the closure the Desk showed** (#1406): `seenBannedAt` is the
 * closure on the operator's page, and the read and the claim both hold to
 * it, so a late duplicate of a press made under an earlier closure sends
 * nothing under a later one. Every refusal — reopened or closed again
 * since, a deletion scheduled, a link live — is the page being behind
 * (it offers the pill only when none of those holds), so it throws the
 * band's "This changed since the page loaded." and the page reads itself
 * again.
 *
 * The link goes straight after the write, never through the outbox,
 * which would hold the live link (as the confirm links). A send that
 * fails withdraws this link, so the Desk's row reads NOT SENT and the
 * next press sends a fresh one (law 8c): the error is the operator's to
 * see. A send that never finished — the Worker stopped, or the withdrawal
 * failed — leaves a link that lives only the send window (#1359), so the
 * next press after it sends; one that went lives its week from the press.
 */
export async function sendDeletionLink(
  db: PrimaryCoreDb,
  press: Readonly<{ userId: string; seenBannedAt: number }>,
  deps: EmailDeps,
  now = nowSeconds(),
): Promise<SendResult> {
  const { userId, seenBannedAt } = press;
  const account = await closedAccountOf(db, userId);
  // A scheduled deletion is refused by the claim's hold, below.
  if (account?.bannedAt !== seenBannedAt) throw changedSinceLoaded();
  const expiresAt = now + DELETION_LINK_TTL_S;
  // Read before the claim (#1277), which needs nothing from it: a read
  // that fails then leaves no link behind it.
  // The Desk presses this, so the request's device is the operator's: the
  // runner's day is their place's, else UTC (#1110).
  const until = deletionDay(expiresAt, await homeZoneOnly(db, userId));
  // Held to the closure the Desk showed (#1379, #1406), and to no deletion
  // scheduled: a Reopen since, a new closure, or the runner's own request
  // landing since writes no link.
  const claimed = await claimFreshEmailLink(
    db,
    {
      userId,
      purpose: "delete",
      email: account.email,
      heldTo: sql`exists (select 1 from ${userProfiles} where ${eq(userProfiles.userId, userId)} and ${eq(userProfiles.bannedAt, seenBannedAt)}) and not exists (select 1 from ${accountDeletions} where ${eq(accountDeletions.userId, userId)})`,
    },
    now,
  );
  if (claimed === undefined) throw changedSinceLoaded();
  try {
    await deliverEmail(
      new Uncounted("operator"),
      db,
      {
        to: { userId },
        template: {
          kind: "deletion_link",
          url: deletionLinkUrl(deps.origin, claimed.token),
          until,
          handle: account.handle,
        },
      },
      deps,
    );
  } catch (error) {
    // This press's link, by its hash (#1278): a later press may have
    // written its own over it once the send window ran out.
    await withdrawClaimedLink(db, claimed);
    throw error;
  }
  await markLinkSent(db, claimed, now);
  return { status: "sent", expiresAt };
}

function deleteLinkOf(userId: string): SQL {
  return sql`${eq(emailVerifications.userId, userId)} AND ${eq(emailVerifications.purpose, "delete")}`;
}

/**
 * The link's page (round 64 #374.3): the ask while the link can be spent,
 * what it did once it has, or that it doesn't work. `handle` is absent
 * for a runner closed before they picked one.
 */
export type DeletionLanding =
  | {
      readonly state: "ask";
      readonly handle: string | undefined;
      readonly day: string;
    }
  | { readonly state: "done"; readonly day: string }
  | { readonly state: "used"; readonly day: string }
  | { readonly state: "expired" };

const EXPIRED: DeletionLanding = { state: "expired" };

/**
 * The guard on the link's spend, which a press that lost the race misses.
 */
const SPENT = "link-spent";

/**
A link that can still be spent, with what its page says about the account.
*/
interface Spendable {
  readonly link: ReadLink<"delete">;
  readonly zone: ViewerZone;
  readonly handle: string | undefined;
}

/**
 * The link while it can be spent, or the page it ends on. A bad token, an
 * account that is open again or gone, a link that ran out, or one Reopen
 * withdrew all end on the same page (LINK EXPIRED), so it tells nobody
 * which.
 */
async function spendableOrEnd(
  db: Db,
  token: unknown,
  now: number,
): Promise<Spendable | DeletionLanding> {
  const link = await readEmailLink(db, token, DELETE);
  if (link === undefined) return EXPIRED;
  const account = await closedAccountOf(db, link.userId);
  if (account === undefined) return EXPIRED;
  const zone = await viewerZone(db, link.userId);
  if (link.usedAt !== undefined) {
    return usedEnd(await pendingDeletionOf(db, link.userId), zone);
  }
  return now < link.expiresAt
    ? { link, zone, handle: account.handle }
    : EXPIRED;
}

/**
 * A spent link's page: the day its deletion lands, while it is pending.
 */
function usedEnd(
  pending: { purgeAfter: number } | undefined,
  zone: ViewerZone,
): DeletionLanding {
  return pending === undefined
    ? EXPIRED
    : { state: "used", day: deletionDay(pending.purgeAfter, zone) };
}

/**
 * The page as it opens: claims nothing and writes nothing, so a scanner
 * or a preview fetching the link spends nothing.
 */
export async function readDeletionLanding(
  db: Db,
  token: unknown,
  now = nowSeconds(),
): Promise<DeletionLanding> {
  const found = await spendableOrEnd(db, token, now);
  return "state" in found
    ? found
    : {
        state: "ask",
        handle: found.handle,
        day: deletionDay(now + DELETION_GRACE_S, found.zone),
      };
}

/**
What spending the link does after it lands: the email sent, Strava disconnected.
*/
export type DeletionLinkEffects = Pick<
  DeletionEffects,
  "keepAlive" | "report" | "settle" | "disconnectStrava"
>;

/**
 * "Delete my account": one batch that spends the link (law 2), schedules
 * the purge a week on — only while the account is still closed — and owes
 * the delete-scheduled email (law 8c, round 64 #374.4). The spend and the
 * schedule are guarded, so they land together or not at all: a batch that
 * fails spends nothing, and the next press tries again. Two presses at
 * once schedule once; the other reads "already used". `db` is the
 * primary's.
 */
export async function confirmDeletionLink(
  db: PrimaryCoreDb,
  token: unknown,
  effects: DeletionLinkEffects,
  now = nowSeconds(),
): Promise<DeletionLanding> {
  const found = await spendableOrEnd(db, token, now);
  if ("state" in found) return found;
  const { link, zone } = found;
  const { userId } = link;
  const purgeAfter = now + DELETION_GRACE_S;
  const day = deletionDay(purgeAfter, zone);
  const debt = oweOutbox(
    emailDebt(
      // Owed in the batch that spends the link, which lands once.
      new Uncounted("claimed"),
      {
        to: { userId },
        template: { kind: "deletion_scheduled", day, closed: true },
      },
      // The deletion it names (#1334): Keep and a new request since leave
      // it unsent.
      {
        dedupeKey: `deletion_scheduled:${userId}:${String(purgeAfter)}`,
        generation: purgeAfter,
      },
    ),
  );
  // The claim this batch writes, and no earlier one.
  const scheduled = sql`${eq(accountDeletions.userId, userId)} AND ${eq(accountDeletions.requestedAt, now)}`;
  const written = await runGuarded(db, [
    ...guarded(db, emailLinkSpend(db, link, now), SPENT),
    ...guarded(
      db,
      deletionWhileClosed(db, { userId, requestedAt: now, purgeAfter }),
      "still-closed",
    ),
    outboxInsertWhere(
      db,
      debt,
      { table: accountDeletions, where: scheduled },
      now,
    ),
  ]);
  if (!written.ok) {
    // Spent by another press since the read, which reads "already used";
    // or reopened since the read, which scheduled nothing.
    return written.missed === SPENT
      ? readDeletionLanding(db, token, now)
      : EXPIRED;
  }
  effects.keepAlive(effects.settle(db, debt, effects.report));
  // Secondary to the deletion (law 5), as a runner's own request is.
  try {
    await effects.disconnectStrava(userId);
  } catch (error) {
    effects.report(error, { surface: "deletion-link-strava", userId });
  }
  return { state: "done", day };
}

/**
 * The deletion's claim, written only while the account is still closed:
 * the runner's own request (`asked`), every other column its default.
 */
function deletionWhileClosed(
  db: Db,
  row: Readonly<{ userId: string; requestedAt: number; purgeAfter: number }>,
) {
  const stillClosed = sql`exists (select 1 from ${userProfiles} where ${eq(userProfiles.userId, row.userId)} and ${userProfiles.bannedAt} is not null)`;
  return db
    .insert(accountDeletions)
    .select(rowWhere(accountDeletions, { ...row, cause: "asked" }, stillClosed))
    .onConflictDoNothing()
    .returning({ userId: accountDeletions.userId });
}

/**
 * An "Under 18" closure (round 64 #373): the deletion scheduled in the
 * closure's own batch, with no link, and the age email (#374.2) in place
 * of the closure email. A runner who had asked already keeps their own
 * date and cause, and the email says that date; their deletion is marked
 * as an age closure's all the same (`closedUnder18At`). `isForAge` false is
 * every other closure, which schedules nothing and leaves the email to
 * the ban's.
 *
 * Every closure, for age or not, withdraws the runner's open change-email
 * link in the same batch: the closure ends their sessions, and the link
 * goes with them.
 *
 * **Held to the deletion its read saw** (#1377), so the email's day is
 * always the row's: the marker only on the row with the date read, or a
 * fresh row only where there was none. Each is guarded, and the closure's
 * batch is run guarded, so a request or a Keep in between closes nothing
 * and owes nothing, and the Desk is told the account changed.
 */
export interface AgeClosure {
  readonly writes: (database: Db) => BatchItem<"sqlite">[];
  readonly email: BuiltEmailMessage<"email"> | undefined;
  /**
   * The Strava revoke's fast path, once the closure's batch has landed
   * (#1497). Nothing for another closure, or a runner never connected.
   */
  readonly afterwards: StravaDisconnection["afterwards"];
}

export async function ageClosure(
  db: PrimaryCoreDb,
  userId: string,
  isForAge: boolean,
  now = nowSeconds(),
): Promise<AgeClosure> {
  if (!isForAge) {
    return {
      writes: (database) => [changeLinkWithdrawal(database, userId)],
      email: undefined,
      afterwards: undefined,
    };
  }
  // Strava is disconnected at once (owner, 2026-12-03): the grant is
  // revoked in the closure's batch, not at the purge a week on.
  const strava = await stravaDisconnectionOf(db, userId, now);
  const pending = await pendingDeletionOf(db, userId);
  const purgeAfter = pending?.purgeAfter ?? now + DELETION_GRACE_S;
  const theRowRead = and(
    eq(accountDeletions.userId, userId),
    eq(accountDeletions.purgeAfter, purgeAfter),
  );
  const stored = await firstColumnWhere(
    db,
    userProfiles,
    userProfiles.username,
    eq(userProfiles.userId, userId),
  );
  const handle = stored ?? undefined;
  // A Desk closure: the operator's device is not the runner's (#1110).
  const day = deletionDay(purgeAfter, await homeZoneOnly(db, userId));
  return {
    writes: (database) => [
      ...guarded(
        database,
        pending === undefined
          ? // None pending: a fresh row, a week on, and none if the runner
            // asked since the read.
            database
              .insert(accountDeletions)
              .values({
                userId,
                requestedAt: now,
                purgeAfter,
                cause: "under_18",
                closedUnder18At: now,
              })
              .onConflictDoNothing()
          : // A runner who had asked keeps their cause and date: only the
            // marker is set, so the purge still knows the closure was for
            // age, and only on the deletion the read saw.
            database
              .update(accountDeletions)
              .set({ closedUnder18At: now })
              .where(theRowRead),
        "age-deletion",
      ),
      ...strava.writes(),
      changeLinkWithdrawal(database, userId),
    ],
    afterwards: strava.afterwards,
    email: emailDebt(
      new Uncounted("operator"),
      {
        to: { userId },
        template: {
          kind: "account_closed_age",
          day,
          ...(handle !== undefined && { handle }),
        },
      },
      // This closure's email (#1417): its `banned_at` is `now`.
      closureEmailKey(userId, now),
    ),
  };
}

/**
 * What stops Reopen (owner, 2026-11-27): a deletion the runner chose —
 * through the link, or before the account was closed — or a purge that
 * has started. As SQL, for the lift's own `WHERE`.
 */
export function reopenHeldBy(userId: string): SQL {
  const held = and(
    eq(accountDeletions.userId, userId),
    or(
      eq(accountDeletions.cause, "asked"),
      sql`${accountDeletions.purgeStartedAt} IS NOT NULL`,
    ),
  );
  return sql`EXISTS (SELECT 1 FROM ${accountDeletions} WHERE ${held})`;
}

/**
 * What a Reopen also undoes, in its batch and only where it reopens
 * (`reopening`, the lift's own condition): an age closure's deletion that
 * has not started ("Reopening before then also cancels the deletion."),
 * and any deletion link ("Reopening cancels it.").
 */
export function reopenDeletionWrites(
  db: Db,
  userId: string,
  reopening: Readonly<{ table: SQLiteTable; where: SQL }>,
): BatchItem<"sqlite">[] {
  const reopens = sql`EXISTS (SELECT 1 FROM ${reopening.table} WHERE ${reopening.where})`;
  return [
    // batch-unguarded -- cancels an age closure's deletion only where the lift
    // beside it reopens (`reopens`) and only one that has not started; an
    // account with none has nothing to cancel
    db
      .delete(accountDeletions)
      .where(
        and(
          eq(accountDeletions.userId, userId),
          eq(accountDeletions.cause, "under_18"),
          isNull(accountDeletions.purgeStartedAt),
          reopens,
        ),
      ),
    // batch-unguarded -- an account with no deletion link has none to cancel,
    // and like the delete before it this is held to the lift's own condition
    // (`reopens`)
    db
      .delete(emailVerifications)
      .where(sql`${deleteLinkOf(userId)} AND ${reopens}`),
  ];
}

/**
 * Each listed account's deletion link, for the Desk's panel: when it
 * runs out, whether it was used, and when it was read (#1469), taken
 * after the read: a link claimed before it runs out within the send
 * window of then, whenever the page's own time was taken. One read over
 * a chunk of ids, on the `(user_id, purpose)` index.
 */
export interface DeletionLinkState {
  readonly expiresAt: number;
  readonly isUsed: boolean;
  readonly readAt: number;
}

export async function deletionLinksOf(
  db: Db,
  userIds: readonly string[],
  clock: () => number = nowSeconds,
): Promise<[string, DeletionLinkState][]> {
  const rows = await db
    .select({
      userId: emailVerifications.userId,
      expiresAt: emailVerifications.expiresAt,
      usedAt: emailVerifications.usedAt,
    })
    .from(emailVerifications)
    .where(
      and(
        // in-list-bounded -- one chunk of a Desk page's ids: deskRunners hands this to readInChunks
        inArray(emailVerifications.userId, [...userIds]),
        eq(emailVerifications.purpose, "delete"),
      ),
    );
  const readAt = clock();
  return rows.map((row) => [
    row.userId,
    { expiresAt: row.expiresAt, isUsed: row.usedAt !== null, readAt },
  ]);
}
