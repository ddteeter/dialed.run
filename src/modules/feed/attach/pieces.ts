/**
 * Change pieces (Round 65 · 380, #1258): A2 reopened from a logged kit,
 * with the entry's pieces pressed, and the save that makes the kit hold
 * what was picked.
 *
 * **Nothing is recounted here, because nothing is stored to recount.**
 * Worn counts, the conditions consensus and "worn by N" are all read
 * from `outfit_entry_items` as they are asked, and `run_conditions` holds
 * no pieces, so the saved rows are the recount. What is stored elsewhere
 * is a PUBLIC kit's page at the edge, which is purged.
 *
 * In `attach` because it is A2's screen; the reads mirror
 * `attach-context.ts`'s, keyed by the entry rather than the run.
 */
import { and, eq, exists, inArray, sql } from "drizzle-orm";

import {
  outfitEntries,
  outfitEntryItems,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import { kitCacheTags, type PurgeTags } from "../../../lib/cache-tags";
import type { Audience } from "../../../lib/contracts";
import { WORLD_AUDIENCE } from "../../../lib/contracts";
import { ForbiddenError } from "../../../lib/errors";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { selectOwnedRow } from "../../../lib/sql/owned";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import type { Conditions } from "../conditions";
import { heldTo, kitRowsOf, ownEntry } from "../entries";
import { ownRunConditions } from "./attach-context";
import { pickerGroups, type PickerGroup } from "./picker";

/**
 * A piece the kit holds now, and the flag it carries: what the save bar
 * names when it comes off ("Winter tights comes off, and its TOO MUCH flag
 * with it.").
 */
interface KitPiece {
  itemId: string;
  flag: "too_much" | "not_enough" | undefined;
}

export interface PiecesContext {
  entryId: string;
  /**
  The run's own conditions, which A2's filter matches on, or none.
  */
  conditions: Conditions | undefined;
  groups: PickerGroup[];
  pieces: KitPiece[];
  /**
  Who sees the kit: on a shared one, the save says runners see the change.
  */
  audience: Audience;
  /**
  The entry's revision as this read found it, which the save sends back as
  the state it saw (design 321).
  */
  revision: number;
}

/**
 * The runner's own entry, its run's conditions, the closet as A2 draws
 * it, and the pieces the kit holds. Nothing for an entry that is someone
 * else's or not there: scoped in SQL, the two read alike, as
 * `attach-context.ts`'s run does.
 */
export async function piecesContext(
  userId: string,
  entryId: string,
): Promise<PiecesContext | undefined> {
  const database = coreDb();
  const entry = await selectOwnedRow(database, outfitEntries, {
    id: entryId,
    userId,
  });
  if (entry === undefined) return undefined;
  const [rows, found] = await Promise.all([
    flagsOnKit(database, entryId),
    // The run and its reading, as A2 reads them for a new kit.
    ownRunConditions(userId, entry.runId),
  ]);
  const conditions = found?.conditions;
  return {
    entryId: entry.id,
    conditions,
    groups: await pickerGroups(
      userId,
      conditions,
      rows.map((row) => row.itemId),
    ),
    pieces: rows.map((row) => ({
      itemId: row.itemId,
      flag: row.flag ?? undefined,
    })),
    audience: entry.audience,
    revision: entry.revision,
  };
}

/**
 * Each piece on the kit and its flag, in the order they were put on it,
 * as the kit's pages list them (`safety/rules/kit-pieces.ts`): the save
 * bar names them so.
 */
function flagsOnKit(database: ReturnType<typeof coreDb>, entryId: string) {
  const onEntry = eq(outfitEntryItems.entryId, entryId);
  return database
    .select({ itemId: outfitEntryItems.itemId, flag: outfitEntryItems.flag })
    .from(outfitEntryItems)
    .where(onEntry)
    .orderBy(sql`${outfitEntryItems}.rowid`);
}

export interface ChangePiecesInput {
  userId: string;
  entryId: string;
  /**
  The kit as it is to be, whole: what is not in it comes off.
  */
  itemIds: readonly string[];
  /**
  The entry's revision the screen loaded (design 321).
  */
  seenRevision: number;
}

/**
 * Makes the kit hold `itemIds`, in one batch. A piece that stays keeps its
 * row, and so its flag and its place in the kit's order; a piece taken off
 * loses its row, flag and all; a piece added comes with no flag. The
 * verdict, the tags and the effort are not touched.
 *
 * Held to the revision the screen loaded (design 321, #1404): the batch
 * moves the entry's revision only from the one seen, guarded, so a late
 * duplicate of an older press, after the kit changed since, is refused
 * with "This changed since the page loaded." and writes nothing. A press
 * whose list is the kit as it stands, a retry of one that landed among
 * them, finds no difference and answers as saved: it changes nothing.
 *
 * A piece added must be the runner's own and not retired, as A2 holds a
 * new kit to (`attachKit`); a retired piece already on the kit may stay,
 * since staying is not joining.
 */
export async function changePieces(
  input: ChangePiecesInput,
  purge: PurgeTags,
): Promise<void> {
  const database = primaryCoreDb();
  const entry = await ownEntry(
    database,
    input.entryId,
    input.userId,
    "cannot change another user's kit",
  );

  const kitRows = await database
    .select({ itemId: outfitEntryItems.itemId })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, input.entryId));
  const onKitIds = kitRows.map((row) => row.itemId);
  const onKit = new Set(onKitIds);
  const wanted = new Set(input.itemIds);
  // Once each, however often the list names a piece.
  const added = [
    ...new Set(input.itemIds.filter((itemId) => !onKit.has(itemId))),
  ];
  const removed = onKitIds.filter((itemId) => !wanted.has(itemId));
  await requireJoinable(database, input.userId, added);

  const statements = [
    ...(removed.length === 0
      ? []
      : [removedRows(database, input.entryId, removed)]),
    ...(added.length === 0 ? [] : [addedRows(database, input.entryId, added)]),
  ];
  const [first, ...rest] = statements;
  // The same kit again: nothing to write, and nothing changed to purge.
  if (first === undefined) return;
  // A changed kit is a new revision of the entry (design 321): a verdict
  // or a backlog row loaded over the old pieces is then refused, rather
  // than saved against pieces it never showed.
  const held = heldTo(input);
  const heldUpdate = database
    .update(outfitEntries)
    .set({ revision: held.revision })
    .where(held.where);
  const saved = await runGuarded(database, [
    ...guarded(database, heldUpdate, "kit-revision"),
    first,
    ...rest,
  ]);
  if (!saved.ok) throw changedSinceLoaded();
  // Design 163: a PUBLIC kit's page lists its pieces.
  if (entry.audience === WORLD_AUDIENCE) {
    purge(kitCacheTags(input.userId, input.entryId));
  }
}

/**
 * The rows of the pieces taken off, by the table's own key, flags and all.
 */
function removedRows(
  database: PrimaryCoreDb,
  entryId: string,
  itemIds: string[],
) {
  // in-list-bounded -- the pieces taken off one kit, at most MAX_KIT_ITEMS (feed/inputs.ts)
  const taken = inArray(outfitEntryItems.itemId, itemIds);
  return database
    .delete(outfitEntryItems)
    .where(and(eq(outfitEntryItems.entryId, entryId), taken));
}

/**
 * Refuses a piece that may not join a kit: someone else's, one that is
 * not there, or a retired one. Read before the batch, which cannot branch.
 * With nothing added it asks for no id, and D1 is asked an `IN ()` that
 * scans nothing.
 */
async function requireJoinable(
  database: PrimaryCoreDb,
  userId: string,
  itemIds: readonly string[],
): Promise<void> {
  // in-list-bounded -- the pieces a kit gains, at most MAX_KIT_ITEMS (feed/inputs.ts)
  const ownedIds = inArray(wardrobeItems.id, [...itemIds]);
  const rows = await database
    .select({ id: wardrobeItems.id })
    .from(wardrobeItems)
    .where(
      and(
        ownedIds,
        eq(wardrobeItems.userId, userId),
        eq(wardrobeItems.retired, false),
      ),
    );
  const joinable = new Set(rows.map((row) => row.id));
  if (itemIds.some((itemId) => !joinable.has(itemId))) {
    throw new ForbiddenError(
      "a kit may take only the runner's own pieces still in the closet",
    );
  }
}

/**
 * The added pieces' rows, held to the entry still being there when the
 * batch runs: an entry its runner deleted since the read gains no row
 * naming nothing (`kitRowsOf` leaves out a garment gone since, too).
 */
function addedRows(
  database: PrimaryCoreDb,
  entryId: string,
  itemIds: string[],
) {
  const entryIsThere = exists(
    database
      .select({ one: sql`1` })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId)),
  );
  return kitRowsOf(database, entryId, itemIds, entryIsThere);
}
