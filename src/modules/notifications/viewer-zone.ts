/**
 * The zone a signed-in runner's own times read in — their runs, their
 * notifications, their rate limits, their export's expiry and their
 * deletion day (R-96 (3)).
 *
 * The home place's zone (`user_profiles.time_zone`, design 142), else the
 * zone of the device the request came from (`./device-zone`, the cookie
 * the head script writes), else none, which the formatters mark as the UTC
 * they fall back to (the owner, 2026-11-26 and 2026-12-05, #1110; this
 * replaces 2026-11-05's "not a cookie; not the browser" for these times).
 * Never a run's zone, which is onboarding's `runnerTimeZone` fallback and
 * right for a day boundary but wrong for "what time is it where you live".
 *
 * Here rather than in onboarding, which owns the column's writers: account
 * needs this read, and account → onboarding → feed → account is a cycle.
 * Notifications imports neither, so both can reach it.
 */
import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { userProfiles } from "../../db/schema-core";
import { homeZoneOf } from "../../lib/dates";
import type { ViewerZone } from "../../lib/dates";
import { firstColumnWhere } from "../../lib/sql/keyed-read";
import { requestDeviceZone } from "./device-zone";

type Db = DrizzleD1Database<Record<string, unknown>>;

/**
 * The runner's own clock: their place's zone, else their device's.
 */
export async function viewerZone(db: Db, userId: string): Promise<ViewerZone> {
  const home = await homeZoneOnly(db, userId);
  return home.homeZone === undefined ? homeZoneOf(requestDeviceZone()) : home;
}

/**
 * The runner's place's zone and nothing else, for a time the runner's own
 * device is not behind: one the Desk writes into an email about them.
 */
export async function homeZoneOnly(
  db: Db,
  userId: string,
): Promise<ViewerZone> {
  return homeZoneOf(
    await firstColumnWhere(
      db,
      userProfiles,
      userProfiles.timeZone,
      eq(userProfiles.userId, userId),
    ),
  );
}
