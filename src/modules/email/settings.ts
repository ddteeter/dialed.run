import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { user } from "../../db/schema-auth";
import { firstColumnWhere } from "../../lib/sql/keyed-read";
import { emailSwitchOf } from "./preferences";

type Db = ReturnType<typeof drizzle>;

/**
 * What Settings › Notifications shows (round 26 #19): "Emails go to
 * {address}", and the one switch there is.
 */
export interface NotificationSettings {
  readonly email: string;
  readonly runReminder: boolean;
  /**
   * The switch's revision as loaded, which its first press sends back
   * (design 321, #1403).
   */
  readonly runReminderRevision: number;
}

export async function notificationSettings(
  db: Db,
  userId: string,
): Promise<NotificationSettings> {
  const [email = "", reminder] = await Promise.all([
    firstColumnWhere(db, user, user.email, eq(user.id, userId)),
    emailSwitchOf(db, userId, "run_reminder"),
  ]);
  return {
    email,
    runReminder: reminder.email,
    runReminderRevision: reminder.revision,
  };
}
