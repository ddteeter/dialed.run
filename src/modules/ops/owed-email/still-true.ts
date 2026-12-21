/**
 * Whether an owed email still says something true (#1334, design 314).
 * An email waits in the outbox until its fast path or the drain sends it,
 * and a later event can reverse what it reports: a closure lifted, a
 * deletion kept, a revoked invite. Nothing withdraws the debt, so the
 * handler asks this when it sends, and an email whose state has gone
 * settles unsent, as a skipped send does.
 *
 * **A table over every kind**, as `lib/contracts/email.ts`'s
 * `PREFERENCE_OF` is, so a lane adding a kind has to say whether it can go
 * stale: the compiler refuses a kind this does not name. `"always"` is a
 * kind nothing reverses before it sends, one never owed at all (a
 * link, sent at once), or one its handler checks as it rewrites it (a
 * removal reminder summary's recount). Here rather than in the contract,
 * because each check is a read, and contracts run in the browser too.
 *
 * Each check is one read on a primary key or a unique index, on the
 * tables themselves: `account` imports this module's fast path, so this
 * module cannot import `account`.
 */
import { and, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import {
  accountDeletions,
  dataExports,
  inviteCodes,
  stravaConnections,
  userProfiles,
} from "../../../db/schema-core";
import { REVOKE_UNDO_S } from "../../../lib/contracts/access";
import type {
  EmailKind,
  EmailRecipient,
  EmailTemplate,
} from "../../../lib/contracts/email";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import type { PayloadOf } from "../../../lib/sql/outbox";
import { isReminderStillOwed } from "../../runs";
import { isRemovalUndecided, isReportUndecided } from "../../safety/reports";

type Db = ReturnType<typeof drizzle>;

type TemplateOf<K extends EmailKind> = Extract<EmailTemplate, { kind: K }>;

/**
An owed email of one kind: what the check reads.
*/
type OwedOf<K extends EmailKind> = Omit<PayloadOf<"email">, "email"> & {
  readonly email: Readonly<{ to: EmailRecipient; template: TemplateOf<K> }>;
};

type StillTrue<K extends EmailKind> = (
  db: Db,
  owed: OwedOf<K>,
  now: number,
) => Promise<boolean>;

/**
 * The runner an email goes to, for a check about their account. An email
 * to a typed address has no account to ask about; a kind checked by its
 * runner is never sent to one, and if it were, it would read as gone.
 */
function runnerOf(to: EmailRecipient): string | undefined {
  return "userId" in to ? to.userId : undefined;
}

/**
 * Runs a check about the runner an email goes to; false when there is no
 * account to ask about.
 */
async function isTrueOfRunner(
  to: EmailRecipient,
  isTrueOf: (userId: string) => Promise<boolean>,
): Promise<boolean> {
  const userId = runnerOf(to);
  return userId !== undefined && (await isTrueOf(userId));
}

/**
 * The account is closed: by the closure `bannedAt` names, when one is
 * given, or by any.
 */
function hasClosure(
  db: Db,
  userId: string,
  bannedAt?: number,
): Promise<boolean> {
  return hasRowWhere(
    db,
    userProfiles,
    userProfiles.userId,
    and(
      eq(userProfiles.userId, userId),
      bannedAt === undefined
        ? isNotNull(userProfiles.bannedAt)
        : eq(userProfiles.bannedAt, bannedAt),
    ),
  );
}

/**
 * The account is closed by the closure the email was owed for (#1417):
 * its generation is that closure's `banned_at`, so after a Reopen and a
 * new closure the first closure's notice goes unsent, and the new one's
 * goes. A row with no generation (an earlier deploy's, law 9) checks
 * that the account is closed at all.
 */
const isClosedNow: StillTrue<"account_closed" | "account_closed_age"> = (
  db,
  { email, generation },
) => isTrueOfRunner(email.to, (userId) => hasClosure(db, userId, generation));

/**
 * The account is open: no closure on its profile. A runner with no
 * profile row was never closed.
 */
const isOpenNow: StillTrue<"account_reopened"> = (db, { email }) =>
  isTrueOfRunner(email.to, async (userId) => !(await hasClosure(db, userId)));

/**
 * The date a delete-scheduled email names: its generation, or, for a row
 * owed before the generation was written (law 9), the last part of its
 * key, where both owing sites put the same `purge_after`. A key with no
 * date checks the state alone.
 */
function scheduledFor({
  generation,
  dedupeKey,
}: Pick<PayloadOf<"email">, "generation" | "dedupeKey">): number | undefined {
  if (generation !== undefined) return generation;
  const keyed = Number(dedupeKey.slice(dedupeKey.lastIndexOf(":") + 1));
  return Number.isSafeInteger(keyed) ? keyed : undefined;
}

/**
 * The deletion the email names is still pending, by its `purge_after`:
 * Keep, then a fresh request, is a different date, and the first email's
 * day is not that one. And still the runner's to keep: once the Desk
 * closed them for age (`closedUnder18At`), the age email names the day,
 * and this one's "log in and keep it" no longer can be done.
 */
const isDeletionPending: StillTrue<"deletion_scheduled"> = (db, owed) =>
  isTrueOfRunner(owed.email.to, (userId) => {
    const day = scheduledFor(owed);
    return hasRowWhere(
      db,
      accountDeletions,
      accountDeletions.userId,
      and(
        eq(accountDeletions.userId, userId),
        isNull(accountDeletions.closedUnder18At),
        day === undefined ? undefined : eq(accountDeletions.purgeAfter, day),
      ),
    );
  });

/**
Strava is still disconnected: a reconnect since makes the email untrue.
*/
const isStravaDisconnected: StillTrue<"strava_disconnected"> = (
  db,
  { email },
) =>
  isTrueOfRunner(
    email.to,
    async (userId) =>
      !(await hasRowWhere(
        db,
        stravaConnections,
        stravaConnections.userId,
        eq(stravaConnections.userId, userId),
      )),
  );

/**
 * The invite's code still works: D7's Revoke since takes the email back,
 * once its Undo has run out. Within it the email still goes, so an Undo
 * does not lose an invite the drain reached meanwhile.
 */
const isInviteLive: StillTrue<"invite"> = (db, { email }, now) =>
  hasRowWhere(
    db,
    inviteCodes,
    inviteCodes.id,
    and(eq(inviteCodes.code, email.template.code), liveOrUndoable(now)),
  );

/**
Not revoked, or revoked so lately that Undo can still take it back.
*/
function liveOrUndoable(now: number) {
  return or(
    isNull(inviteCodes.revokedAt),
    gt(inviteCodes.revokedAt, now - REVOKE_UNDO_S),
  );
}

/**
 * A Strava reminder's email (design 140): checked when it is due, as it
 * always was — no reminder from its landing still unread, the runner
 * disconnected, or the day's email already gone, and it goes unsent. A
 * reminder owed with no reference (an earlier deploy's) goes as owed.
 */
const isReminderOwed: StillTrue<"run_reminder"> = async (db, { reminder }) =>
  reminder === undefined || (await isReminderStillOwed(db, reminder));

/**
 * The export it announces can still be downloaded (#1419): the runner's,
 * by the link's own token, still `ready` and not past its seven days. A
 * send held up past them would otherwise say "ready" over the dead-link
 * page, once the sweep removed the ZIP. Read as the download reads it
 * (`account`'s `exportFileResponse`), on `data_exports_link`.
 */
const isExportLive: StillTrue<"export_ready"> = (db, { email }, now) =>
  isTrueOfRunner(email.to, (userId) =>
    hasRowWhere(
      db,
      dataExports,
      dataExports.id,
      and(
        eq(dataExports.linkToken, email.template.token),
        eq(dataExports.userId, userId),
        eq(dataExports.status, "ready"),
        gt(dataExports.expiresAt, now),
      ),
    ),
  );

/**
 * The removal a 40-hour reminder or a request's alert is about is still
 * undecided (#1419, #1836): one an operator decided before the drain ran
 * is not told of. One owed with no reference (an earlier deploy's) goes as
 * owed.
 */
const isRemovalOwed: StillTrue<
  "removal_reminder" | "removal_requested"
> = async (db, { removal }) =>
  removal === undefined || (await isRemovalUndecided(db, removal));

/**
The same for a report's alert, which names its subject (#1836).
*/
const isReportOwed: StillTrue<"removal_due"> = async (db, { reported }) =>
  reported === undefined || (await isReportUndecided(db, reported));

const STILL_TRUE: {
  readonly [K in EmailKind]: "always" | StillTrue<K>;
} = {
  verify_email: "always",
  existing_account: "always",
  reset_password: "always",
  email_change: "always",
  access_confirm: "always",
  email_changed: "always",
  run_reminder: isReminderOwed,
  content_removed: "always",
  account_closed: isClosedNow,
  account_closed_age: isClosedNow,
  account_reopened: isOpenNow,
  deletion_link: "always",
  invite: isInviteLive,
  strava_disconnected: isStravaDisconnected,
  deletion_scheduled: isDeletionPending,
  digest: "always",
  removal_due: isReportOwed,
  removal_requested: isRemovalOwed,
  removal_request_received: "always",
  removal_request_decided: "always",
  removal_reminder: isRemovalOwed,
  // Checked by the handler's recount, the one read that also says how
  // many are still undecided (#1467): none left, it goes unsent.
  removal_reminder_summary: "always",
  takedown_valve: "always",
  // A token made is a fact the runner is told of whatever happens to it
  // since: revoked a moment later, it was still made (design 346).
  api_token_created: "always",
  // Sent now, never owed: it carries a live secret.
  api_token_link: "always",
  export_ready: isExportLive,
};

function stillTrueOf<K extends EmailKind>(kind: K): (typeof STILL_TRUE)[K] {
  return STILL_TRUE[kind];
}

async function doesHold<K extends EmailKind>(
  db: Db,
  kind: K,
  owed: OwedOf<K>,
  now: number,
): Promise<boolean> {
  const check = stillTrueOf(kind);
  return check === "always" || (await check(db, owed, now));
}

/**
 * Whether the owed email still says something true, by its kind's check,
 * at `now`.
 */
export function isStillTrue(
  db: Db,
  owed: PayloadOf<"email">,
  now: number,
): Promise<boolean> {
  return doesHold(db, owed.email.template.kind, owed, now);
}
