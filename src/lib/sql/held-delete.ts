import { and, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { changedSinceLoaded } from "../seen-revision";

type Handle = DrizzleD1Database<Record<string, unknown>>;

/**
 * What a held delete came to: it took the row the screen saw, the row is
 * gone already (an earlier press took it: done), or a row still stands
 * where the press looked, one that changed since the page loaded.
 */
export type HeldDelete = "deleted" | "gone" | "changed";

/**
 * An undo held to what the screen saw (designs 321 and 324): delete the
 * row only `asShown`, and read whether a row still `stands` where the
 * press looked, in the same batch, after the delete. A row still standing
 * is one changed since the page loaded (a block made again, a deletion
 * asked again), which the caller refuses.
 *
 * One batch, so the read sees exactly what the delete left, with no
 * window between them for another press. Both select a constant: the
 * answer is whether a row is there, and `stands` names the row by its
 * key, so it is one index probe.
 */
export async function heldDelete(
  db: Handle,
  table: SQLiteTable,
  where: Readonly<{ asShown: SQL | undefined; stands: SQL | undefined }>,
): Promise<HeldDelete> {
  const [deleted, left] = await db.batch([
    // batch-unguarded -- the read after it is the answer: a row the delete
    // missed is either gone already (done) or changed since (refused)
    db
      .delete(table)
      .where(where.asShown)
      .returning({ one: sql<number>`1` }),
    db
      .select({ one: sql<number>`1` })
      .from(table)
      .where(where.stands),
  ]);
  if (deleted.length > 0) return "deleted";
  return left.length > 0 ? "changed" : "gone";
}

/**
 * A held delete as a press's answer: whether it took the row. `false` is
 * a row an earlier press took, which a press reads as done. A row that
 * changed since the page loaded is refused, so the page reads it again.
 */
export function didTakeAsShown(outcome: HeldDelete): boolean {
  if (outcome === "changed") throw changedSinceLoaded();
  return outcome === "deleted";
}

/**
 * Takes back the row a page showed, by when it was made (#1405, #1831): an
 * Unblock its block, an Unfollow its follow. A late duplicate, after the
 * runner made it again, is refused and leaves the new one. A row already
 * gone (a retry of a press that landed) is done.
 *
 * The page read the time after the row was made, so only a row, a load, the
 * press and a second row all in one second could share it.
 */
export async function takeBackAsShown(
  db: Handle,
  table: SQLiteTable,
  row: SQL | undefined,
  made: Readonly<{ at: SQLiteColumn; shown: number }>,
): Promise<void> {
  const asShown = and(row, eq(made.at, made.shown));
  didTakeAsShown(await heldDelete(db, table, { asShown, stands: row }));
}
