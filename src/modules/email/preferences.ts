/**
 * A runner's email switches (ACC-11; decision D-43): read at send time,
 * written by Settings › Notifications and by the unsubscribe link.
 */
import { and, eq, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import type { PrimaryCoreDb } from "../../env";
import { notificationPreferences } from "../../db/schema-core";
import type { EmailPreferenceKind } from "../../lib/contracts/email";
import { changedSinceLoaded } from "../../lib/seen-revision";
import { columnWhere, firstRowWhere } from "../../lib/sql/keyed-read";
import { nowSeconds } from "../../lib/now";

type Db = ReturnType<typeof drizzle>;

/**
 * Where a kind starts before the runner touches it. The reminder is on by
 * default (round 26 #19): it is the one message that gets a run logged.
 */
const DEFAULT_ON: Readonly<Record<EmailPreferenceKind, boolean>> = {
  run_reminder: true,
};

/**
Whether this runner wants this kind of email.
*/
export async function isEmailWanted(
  db: Db,
  userId: string,
  kind: EmailPreferenceKind,
): Promise<boolean> {
  // One row at most: the table is unique on (runner, kind).
  const [isOn] = await columnWhere(
    db,
    notificationPreferences,
    notificationPreferences.email,
    and(
      eq(notificationPreferences.userId, userId),
      eq(notificationPreferences.kind, kind),
    ),
  );
  return isOn ?? DEFAULT_ON[kind];
}

/**
A kind's switch as stored: on or off, and its revision for the next press.
*/
export interface EmailSwitch {
  email: boolean;
  revision: number;
}

/**
 * A kind's switch and its revision, for a screen that sends it back with
 * the next press (design 321, #1403). With no row, the kind's default at
 * revision 0.
 */
export async function emailSwitchOf(
  db: Db,
  userId: string,
  kind: EmailPreferenceKind,
): Promise<EmailSwitch> {
  // One row at most: the table is unique on (runner, kind).
  const row = await firstRowWhere(
    db,
    notificationPreferences,
    and(
      eq(notificationPreferences.userId, userId),
      eq(notificationPreferences.kind, kind),
    ),
  );
  return row === undefined
    ? { email: DEFAULT_ON[kind], revision: 0 }
    : { email: row.email, revision: row.revision };
}

/**
 * Turn a kind on or off, bumping its revision.
 *
 * With no `seenRevision` it always lands: the unsubscribe link and a mail
 * client's one-click, whose duplicate turns an email off again, the safe
 * direction. Opening an unsubscribe link twice turns it off twice.
 *
 * With one it is **held to the revision the screen saw** (design 321,
 * #1403): it lands only `WHERE revision = <seen>`, so a late "on" after
 * an unsubscribe (Settings, the link, or the mail client's one-click)
 * writes nothing. With no row the revision is 0, so the row is made only
 * for a press that saw 0. A press that wrote nothing is refused, unless
 * the switch already says what it asked (a retry of a press that landed).
 */
export async function setEmailPreference(
  db: PrimaryCoreDb,
  userId: string,
  kind: EmailPreferenceKind,
  isOn: boolean,
  seenRevision?: number,
): Promise<EmailSwitch> {
  const now = nowSeconds();
  const revision = notificationPreferences.revision;
  const key = and(
    eq(notificationPreferences.userId, userId),
    eq(notificationPreferences.kind, kind),
  );
  const set = { email: isOn, updatedAt: now, revision: sql`${revision} + 1` };
  const returned = { email: notificationPreferences.email, revision };
  // A held press that saw anything but 0 updates its row held to it; a
  // missing row (revision 0) cannot match. Any other press is an upsert:
  // held to 0 when it saw 0, so a row made since is not written over.
  const [written] =
    seenRevision !== undefined && seenRevision > 0
      ? await db
          .update(notificationPreferences)
          .set(set)
          .where(and(key, eq(revision, seenRevision)))
          .returning(returned)
      : await db
          .insert(notificationPreferences)
          .values({ userId, kind, email: isOn, updatedAt: now, revision: 1 })
          .onConflictDoUpdate({
            target: [
              notificationPreferences.userId,
              notificationPreferences.kind,
            ],
            set,
            ...(seenRevision !== undefined && {
              setWhere: eq(revision, seenRevision),
            }),
          })
          .returning(returned);
  if (written !== undefined) return written;
  const stored = await emailSwitchOf(db, userId, kind);
  if (stored.email === isOn) return stored;
  throw changedSinceLoaded();
}
