import { and, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { idempotencyKeys } from "../../../db/schema-core";
import { nowSeconds } from "../../../lib/now";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { rowWhere } from "../../../lib/sql/row-where";

/**
 * Law 8b's keys for what a runner's form creates on a kit, kept in a row
 * of their own that outlives what they made (design 321, #1404). A key on
 * the entry or photo row went with it: after Retract or Delete photo, a
 * late duplicate of the create found nothing and made the kit, or the
 * photo, again. Nothing deletes these rows but the account's purge.
 */
export type CreateKind = (typeof idempotencyKeys.$inferInsert)["kind"];

/**
 * What the first call with this key made, or nothing: the entry's id, or
 * the photo's stored key. A repeat answers it and writes nothing, whether
 * or not the thing it names is still there. Read from the primary handle
 * a create's own batch uses, so a key written a moment ago is seen.
 */
export async function keyedTarget(
  database: DrizzleD1Database,
  press: Readonly<{ userId: string; kind: CreateKind; key: string }>,
): Promise<string | undefined> {
  return firstColumnWhere(
    database,
    idempotencyKeys,
    idempotencyKeys.targetId,
    and(
      eq(idempotencyKeys.userId, press.userId),
      eq(idempotencyKeys.kind, press.kind),
      eq(idempotencyKeys.idempotencyKey, press.key),
    ),
  );
}

/**
 * The key's row, for the create's own batch, written only `while` its
 * condition holds as the batch runs (the thing it names is there), and
 * never over a row the key already has. Its caller guards it, or says why
 * a miss is right where it runs.
 */
export function keyRow(
  database: DrizzleD1Database,
  press: Readonly<{
    userId: string;
    kind: CreateKind;
    key: string;
    targetId: string;
    while: SQL;
  }>,
) {
  return database
    .insert(idempotencyKeys)
    .select(
      rowWhere(
        idempotencyKeys,
        {
          userId: press.userId,
          kind: press.kind,
          idempotencyKey: press.key,
          targetId: press.targetId,
          createdAt: nowSeconds(),
        },
        press.while,
      ),
    )
    .onConflictDoNothing();
}
