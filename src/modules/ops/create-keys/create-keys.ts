import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  entryPhotos,
  idempotencyKeys,
  imports,
  outfitEntries,
  runs,
  wardrobeItems,
} from "../../../db/schema-core";
import { readInChunks } from "../../../lib/chunked";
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
 * Which of these a runner's press has made, whether or not each is still
 * there: a key's row is written beside what it names and outlives it, so
 * one named here was finished, and one that is not may still be on its way.
 */
export async function storedTargets(
  database: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
  kind: CreateKind,
  targetIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const rows = await readInChunks([...targetIds], (chunk) =>
    database
      .select({ targetId: idempotencyKeys.targetId })
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.userId, userId),
          eq(idempotencyKeys.kind, kind),
          inArray(idempotencyKeys.targetId, chunk),
        ),
      ),
  );
  return new Set(rows.map((row) => row.targetId));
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
 * The keys on the rows `where` matches, written to this table if no row
 * has them yet, so they outlive the rows the batch they ride in deletes
 * (design 325). A row made before the keys moved here has its key only on
 * itself, and taken off without this, a late copy of its create would find
 * no key and make it again. Before the rows go.
 */
function rowKeysKept(
  database: DrizzleD1Database<Record<string, unknown>>,
  kind: CreateKind,
  table: SQLiteTable & {
    id: SQLiteColumn;
    userId: SQLiteColumn;
    idempotencyKey: SQLiteColumn;
  },
  where: SQL | undefined,
) {
  const kept = database
    .select(
      keptColumns(kind, {
        userId: table.userId,
        idempotencyKey: table.idempotencyKey,
        targetId: table.id,
      }),
    )
    .from(table)
    .where(and(where, isNotNull(table.idempotencyKey)));
  // batch-unguarded -- rows whose keys are already kept, that have none, or
  // that are gone since the read, have nothing to keep, and their deletion
  // stands
  return database.insert(idempotencyKeys).select(kept).onConflictDoNothing();
}

/**
 * The keys of a runner's runs, kept as the runs are deleted: each run
 * logged by hand's (kind `run`) and each upload's or Garmin import's
 * behind them (kind `run_import`), so a late copy of the press that made
 * one logs nothing after the Delete, whenever it was made. Never on the
 * account purge's path, which forgets the runner.
 */
export function runKeysKept(
  database: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
  runIds: SQLWrapper,
) {
  return [
    rowKeysKept(
      database,
      "run",
      runs,
      and(eq(runs.userId, userId), inArray(runs.id, runIds)),
    ),
    rowKeysKept(
      database,
      "run_import",
      imports,
      and(eq(imports.userId, userId), inArray(imports.runId, runIds)),
    ),
  ] as const;
}

/**
 * A closet piece's key, kept as the piece is deleted. In the piece's
 * deletion batch, before the row goes.
 */
export function garmentKeyKept(
  database: DrizzleD1Database<Record<string, unknown>>,
  piece: Readonly<{ userId: string; itemId: string }>,
) {
  return rowKeysKept(
    database,
    "garment",
    wardrobeItems,
    and(
      eq(wardrobeItems.id, piece.itemId),
      eq(wardrobeItems.userId, piece.userId),
    ),
  );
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
