import { and, eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { changedSinceLoaded } from "../../../lib/seen-revision";
import { keyedTarget } from "./create-keys";
import type { CreateKind } from "./create-keys";

/**
A table whose rows a runner's form creates under a key on the row.
*/
type KeyedTable = SQLiteTable & {
  id: SQLiteColumn;
  userId: SQLiteColumn;
  idempotencyKey: SQLiteColumn;
};

/**
 * The runner's row a key made, for a press that repeats it (design 325):
 * refused when the row has gone since, since the page the press came from
 * is out of date and there is nothing to answer with. A key the batch
 * found and this read does not (its account went in between) reads
 * `IS NULL`, which no row is: refused like a gone one.
 */
export async function answeredRow<TTable extends KeyedTable>(
  db: DrizzleD1Database,
  table: TTable,
  userId: string,
  targetId: string | undefined,
): Promise<TTable["$inferSelect"]> {
  const none = sql`NULL`;
  const rows = await db
    .select()
    .from(table)
    .where(
      and(eq(table.userId, userId), sql`${table.id} IS ${targetId ?? none}`),
    )
    .limit(1);
  const [row] = rows;
  if (row === undefined) throw changedSinceLoaded();
  return row;
}

/**
 * The runner's row a press's key made, if one has: named by the key's own
 * row (design 325), or, for a row made before the keys moved there, by the
 * key on the row. Refused when the key made a row that has gone since;
 * nothing for a key that made none.
 */
export async function keyedRow<TTable extends KeyedTable>(
  db: DrizzleD1Database,
  table: TTable,
  press: Readonly<{ userId: string; kind: CreateKind; key: string }>,
): Promise<TTable["$inferSelect"] | undefined> {
  const target = await keyedTarget(db, press);
  if (target !== undefined) {
    return answeredRow(db, table, press.userId, target);
  }
  const rows = await db
    .select()
    .from(table)
    .where(
      and(eq(table.userId, press.userId), eq(table.idempotencyKey, press.key)),
    )
    .limit(1);
  return rows[0];
}
