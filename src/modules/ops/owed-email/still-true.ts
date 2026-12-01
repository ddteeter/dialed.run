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
 * kind nothing reverses before it sends, or one never owed at all (a
 * link, sent at once). Here rather than in the contract, because each
 * check is a read, and contracts run in the browser too.
 *
 * Each check is one read on a primary key or a unique index, on the
 * tables themselves: `account` imports this module's fast path, so this
 * module cannot import `account`.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import {
  accountDeletions,
  inviteCodes,
  stravaConnections,
  userProfiles,
} from "../../../db/schema-core";
import type {
  EmailKind,
  EmailRecipient,
  EmailTemplate,
} from "../../../lib/contracts/email";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import type { PayloadOf } from "../../../lib/sql/outbox";
import { isReminderStillOwed } from "../../runs";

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

function hasClosure(db: Db, userId: string): Promise<boolean> {
  return hasRowWhere(
    db,
    userProfiles,
    userProfiles.userId,
    and(eq(userProfiles.userId, userId), isNotNull(userProfiles.bannedAt)),
  );
}

/**
The account is closed: the closure email, and the age closure's.
*/
const isClosedNow: StillTrue<"account_closed" | "account_closed_age"> = (
  db,
  { email },
) => isTrueOfRunner(email.to, (userId) => hasClosure(db, userId));

/**
 * The account is open: no closure on its profile. A runner with no
 * profile row was never closed.
 */
const isOpenNow: StillTrue<"account_reopened"> = (db, { email }) =>
  isTrueOfRunner(email.to, async (userId) => !(await hasClosure(db, userId)));

/**
 * The deletion the email names is still pending: any deletion, for a row
 * owed before the generation was written (law 9); the one it scheduled,
 * by its `purge_after`, once it is. Keep, then a fresh request, is a
 * different date, and the first email's day is not that one.
 */
const isDeletionPending: StillTrue<"deletion_scheduled"> = (
  db,
  { email, generation },
) =>
  isTrueOfRunner(email.to, (userId) =>
    hasRowWhere(
      db,
      accountDeletions,
      accountDeletions.userId,
      and(
        eq(accountDeletions.userId, userId),
        generation === undefined
          ? undefined
          : eq(accountDeletions.purgeAfter, generation),
      ),
    ),
  );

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
The invite's code still works: D7's Revoke since takes the email back.
*/
const isInviteLive: StillTrue<"invite"> = (db, { email }) =>
  hasRowWhere(
    db,
    inviteCodes,
    inviteCodes.id,
    and(
      eq(inviteCodes.code, email.template.code),
      isNull(inviteCodes.revokedAt),
    ),
  );

/**
 * A Strava reminder's email (design 140): checked when it is due, as it
 * always was — no reminder from its landing still unread, the runner
 * disconnected, or the day's email already gone, and it goes unsent. A
 * reminder owed with no reference (an earlier deploy's) goes as owed.
 */
const isReminderOwed: StillTrue<"run_reminder"> = async (db, { reminder }) =>
  reminder === undefined || (await isReminderStillOwed(db, reminder));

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
  removal_due: "always",
  removal_requested: "always",
  removal_request_received: "always",
  removal_request_decided: "always",
  removal_reminder: "always",
  removal_reminder_summary: "always",
  takedown_valve: "always",
  export_ready: "always",
};

function stillTrueOf<K extends EmailKind>(kind: K): (typeof STILL_TRUE)[K] {
  return STILL_TRUE[kind];
}

async function doesHold<K extends EmailKind>(
  db: Db,
  kind: K,
  owed: OwedOf<K>,
): Promise<boolean> {
  const check = stillTrueOf(kind);
  return check === "always" || (await check(db, owed));
}

/**
 * Whether the owed email still says something true, by its kind's check.
 */
export function isStillTrue(
  db: Db,
  owed: PayloadOf<"email">,
): Promise<boolean> {
  return doesHold(db, owed.email.template.kind, owed);
}
