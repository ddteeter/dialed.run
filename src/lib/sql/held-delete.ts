import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

type Handle = DrizzleD1Database<Record<string, unknown>>;

/**
 * An undo held to what the screen saw (designs 321 and 324): delete the
 * row only `asShown`, and say whether a row still `stands` where the
 * press looked, read in the same batch, after the delete. A row still
 * standing is one that changed since the page loaded (a block made again,
 * a deletion asked again), so the caller refuses; none is done, whether
 * this press took it or an earlier one did.
 *
 * One batch, so the read sees exactly what the delete left, with no
 * window between them for another press. The read selects a constant:
 * the answer is whether a row is there, and `stands` names the row by
 * its key, so it is one index probe.
 */
export async function doesStillStandAfter(
  db: Handle,
  table: SQLiteTable,
  where: Readonly<{ asShown: SQL | undefined; stands: SQL | undefined }>,
): Promise<boolean> {
  const [, left] = await db.batch([
    // batch-unguarded -- the read after it is the answer: a row the delete
    // missed is either gone already (done) or changed since (refused)
    db.delete(table).where(where.asShown),
    db
      .select({ one: sql<number>`1` })
      .from(table)
      .where(where.stands),
  ]);
  return left.length > 0;
}
