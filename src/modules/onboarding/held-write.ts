import { and, eq } from "drizzle-orm";
import type {
  SQLiteColumn,
  SQLiteUpdateSetSource,
} from "drizzle-orm/sqlite-core";

import type { PrimaryCoreDb } from "../../env";
import { userProfiles } from "../../db/schema-core";

type ProfileRow = typeof userProfiles.$inferInsert;

/**
 * A write to one of a runner's consent switches, **held to the revision
 * its screen saw** (design 321, #1403): it lands only while the switch's
 * revision is still `seen`, and `set` bumps it. A late duplicate of an
 * older press finds a newer revision and writes nothing.
 *
 * Nothing at signup makes the profile row, and a missing row is at
 * revision 0. So a press that saw 0 is an upsert held to 0 (the row is
 * made, or, if one appeared since, updated only while still at 0), and
 * any other is an update held to its revision, which a missing row
 * cannot match.
 *
 * Answers the columns asked for of the row it wrote, or none for a press
 * that wrote nothing.
 */
export async function heldProfileWrite<
  TColumns extends Record<string, SQLiteColumn>,
>(
  db: PrimaryCoreDb,
  press: Readonly<{
    userId: string;
    seen: number;
    revision: SQLiteColumn;
    /**
    The row a first write makes: the switch, and its revision at 1.
    */
    fresh: Omit<ProfileRow, "userId">;
    /**
    What it writes over a row that has one: the switch, its revision bumped.
    */
    set: SQLiteUpdateSetSource<typeof userProfiles>;
  }>,
  columns: TColumns,
) {
  const heldTo = eq(press.revision, press.seen);
  return press.seen === 0
    ? db
        .insert(userProfiles)
        .values({ userId: press.userId, ...press.fresh })
        .onConflictDoUpdate({
          target: userProfiles.userId,
          set: press.set,
          setWhere: heldTo,
        })
        .returning(columns)
    : db
        .update(userProfiles)
        .set(press.set)
        .where(and(eq(userProfiles.userId, press.userId), heldTo))
        .returning(columns);
}
