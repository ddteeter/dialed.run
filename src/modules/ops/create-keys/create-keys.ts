import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import {
  entryPhotos,
  idempotencyKeys,
  outfitEntries,
  wardrobeItems,
} from "../../../db/schema-core";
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
type CreateKind = (typeof idempotencyKeys.$inferInsert)["kind"];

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

/**
The columns of a key row copied from a target's own row as it goes.
*/
function keptColumns<
  User extends SQLiteColumn,
  Key extends SQLiteColumn,
  Target extends SQLiteColumn,
>(
  kind: CreateKind,
  from: Readonly<{ userId: User; idempotencyKey: Key; targetId: Target }>,
) {
  return {
    userId: from.userId,
    kind: sql<CreateKind>`${kind}`.as(idempotencyKeys.kind.name),
    idempotencyKey: from.idempotencyKey,
    targetId: from.targetId,
    createdAt: sql<number>`${nowSeconds()}`.as(idempotencyKeys.createdAt.name),
  };
}

/**
 * A closet piece's key, kept as the piece is deleted (design 325): the key
 * on the piece's own row, written to this table if no row has it yet. A
 * piece made before the keys moved here has its key only on its row, and
 * taken off without this, a late copy of its Add would find no key and
 * make it again. In the piece's deletion batch, before the row goes.
 */
export function garmentKeyKept(
  database: DrizzleD1Database<Record<string, unknown>>,
  piece: Readonly<{ userId: string; itemId: string }>,
) {
  const kept = database
    .select(
      keptColumns("garment", {
        userId: wardrobeItems.userId,
        idempotencyKey: wardrobeItems.idempotencyKey,
        targetId: wardrobeItems.id,
      }),
    )
    .from(wardrobeItems)
    .where(
      and(
        eq(wardrobeItems.id, piece.itemId),
        eq(wardrobeItems.userId, piece.userId),
        isNotNull(wardrobeItems.idempotencyKey),
      ),
    );
  // batch-unguarded -- a piece whose key is already kept, or that has none,
  // or that is gone since the read, has nothing to keep, and its deletion
  // stands
  return database.insert(idempotencyKeys).select(kept).onConflictDoNothing();
}

/**
 * A photo's key, kept as it is deleted (design 321): the key on the
 * photo's own row, written to this table if no row has it yet. Every
 * upload since 0005 wrote one, and 0005 brought the older ones over, but
 * the Worker before it kept serving until the deploy was promoted, and an
 * upload it took then has its key only on the photo. Taken off without
 * this, a late copy of that upload would find no key and store the photo
 * again. In the photo's deletion batch, before the row goes.
 */
export function photoKeyKept(
  database: DrizzleD1Database<Record<string, unknown>>,
  photoId: string,
) {
  // The photo, only when it carries a key: one made by anything but a
  // form has none to keep.
  const keyedPhoto = and(
    eq(entryPhotos.id, photoId),
    isNotNull(entryPhotos.idempotencyKey),
  );
  const kept = database
    .select(
      keptColumns("entry_photo", {
        userId: outfitEntries.userId,
        idempotencyKey: entryPhotos.idempotencyKey,
        targetId: entryPhotos.photoKey,
      }),
    )
    .from(entryPhotos)
    .innerJoin(outfitEntries, eq(outfitEntries.id, entryPhotos.entryId))
    .where(keyedPhoto);
  // batch-unguarded -- a photo whose key is already kept, or that has none,
  // or that is gone since the read, has nothing to keep, and its deletion
  // stands
  return database.insert(idempotencyKeys).select(kept).onConflictDoNothing();
}
