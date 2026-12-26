/**
 * The closet: garment CRUD on category × layer, filters, and the read-side
 * stats (temp band, performance, pairs-with) that drive screens C and F.
 *
 * Feed (lane 104) isn't merged, so performance/mileage/pairs-with are
 * computed here directly from `outfit_entries` / `outfit_entry_items` /
 * `runs`, always scoped by `outfit_entries.user_id` first so every scan
 * lands on the `entries_user_created` covering index (docs/contracts.md) —
 * never a scan keyed by `item_id` (no index backs that; see the design doc's
 * open questions for the proposal).
 *
 * Convention: nothing here writes the `null` literal (project lint rule).
 * TS-side "no value" is always `undefined`; where a drizzle `.values()`/
 * `.set()` call needs to actually clear a nullable column, `sql\`NULL\``
 * (raw SQL, not the JS keyword) does it — see `orSqlNull`/`boolToSqlValue`.
 */
import type { PrimaryCoreDb } from "../../env";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core";
import type { drizzle } from "drizzle-orm/d1";
import type { z } from "zod";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../db/schema-core";
import type {
  fabricSchema,
  Garment,
  layerSchema,
  PerformanceBucket,
  UiGroup,
  weightSchema,
} from "../../lib/contracts";
import { garmentSchema, uiGroupFor } from "../../lib/contracts";
// Was private to this file until modules/safety needed the same helper.
import { orSqlNull } from "../../lib/sql/sql-null";
import { garmentTypesFor } from "../../lib/contracts/garment-fields";
import type { ProductGender } from "../../lib/contracts/product-genders";
import { isListedName } from "../../lib/contracts/profanity";
import {
  FIELD_REFUSAL_CODE,
  type FieldRefusalOnTheWire,
} from "../../lib/field-refusal";
import { NotFoundError } from "../../lib/errors";
import { newUlid } from "../../lib/ids";
import { topByCount } from "../../lib/top-by-count";
import type { TempRange } from "../../lib/contracts/thermal";
import { estimateTempRange } from "../../lib/contracts/thermal";
import { isUnconfirmed } from "../account/verification";
import { enqueueEnrichment } from "../enrichment";
import { readingProductIds } from "../enrichment/link-reads";
import {
  outboxInsert,
  oweOutbox,
  settleOutbox,
  storageHandlers,
} from "../ops/outbox";
import { captureException } from "../ops/sentry";
import {
  getProductAttributeDefaultsBulk,
  getProductForDetail,
  newRowsFor,
  resolveProduct,
} from "../products";
import { keptProduct } from "../products/links";
import { isListedProductName, type SaveKey } from "../products/matching";
import { claimLimit, type SendClaim } from "../ops/limits";
import {
  answeredRow,
  garmentKeyKept,
  keyRow,
  keyedRow,
  keyedTarget,
} from "../ops/create-keys";
import { guarded, runGuarded } from "../../lib/sql/batch-guard";
import { normalizeIdentity } from "../../lib/normalize";
import type { ProductAttributeDefaults, ProductComposition } from "../products";
import { ownedBy } from "../../lib/sql/owned";
import { withdrawnGarmentUnderReview } from "../safety/review";
import { isDeniedLink } from "../safety/rules";
import { garmentPhotoForgotten } from "../safety/screening";
import { linkDetailOf, type LinkDetail } from "./garment-link";
import { DENIED_LINK } from "./link-copy";
import { nowSeconds } from "../../lib/now";

type Db = ReturnType<typeof drizzle>;
type Layer = z.infer<typeof layerSchema>;
type Weight = z.infer<typeof weightSchema>;
type Fabric = z.infer<typeof fabricSchema>;
export type WardrobeItemRow = typeof wardrobeItems.$inferSelect;
export type ItemOrigin = WardrobeItemRow["origin"];

const RETIRE_CANDIDATE_DAYS = 180;
const SECONDS_PER_DAY = 86_400;
const RETIRE_CANDIDATE_S = RETIRE_CANDIDATE_DAYS * SECONDS_PER_DAY;

/**
Re-exported, not re-declared. This was a third `NotFoundError` — same name
as `modules/feed`'s, incompatible shape (no message argument), and neither
carried the `isNotFound` marker the router duck-types on. One type now,
in `lib/errors.ts`.
*/
export { NotFoundError } from "../../lib/errors";

/**
 * Writes a real SQL NULL for "not stated", which is distinct from false —
 * an unstated flag is what lets a product default fill the gap, so drizzle
 * dropping an `undefined` set-value would silently mean "leave as-is".
 *
 * The 0/1 conversion this used to do is now the column's own codec
 * (mode:"boolean"), so this only handles the null case.
 */
function boolToSqlValue(value: boolean | undefined): boolean | SQL {
  return value ?? sql`NULL`;
}

/**
Null means "not stated"; the column already reads as a boolean otherwise.
*/
export function statedFlag(value: boolean | null): boolean | undefined {
  return value ?? undefined;
}

// ---- Attribute normalization (discriminated union -> flat nullable row) ---

interface NormalizedAttributes {
  layer: Layer | undefined;
  weight: Weight | undefined;
  fabric: Fabric | undefined;
  windResistant: boolean | undefined;
  waterResistant: boolean | undefined;
}

/**
 * Flattens the union to the row shape. `in` narrowing rather than an
 * exhaustive switch over all eight categories: the switch was correct, and
 * the compiler did catch a *new category*, but it silently ignored a new
 * *attribute* — nothing forced a fresh field on an existing variant to be
 * read here. This reads whatever the parsed variant actually carries, so
 * both kinds of change are covered.
 */
function normalizeAttributes(garment: Garment): NormalizedAttributes {
  return {
    layer: "layer" in garment ? garment.layer : undefined,
    weight: "weight" in garment ? garment.weight : undefined,
    fabric: "fabric" in garment ? garment.fabric : undefined,
    windResistant:
      "windResistant" in garment ? garment.windResistant : undefined,
    waterResistant:
      "waterResistant" in garment ? garment.waterResistant : undefined,
  };
}

function estimateForGarment(
  garment: Garment,
  normalized: NormalizedAttributes,
): TempRange | undefined {
  if (garment.estTempLowC !== undefined && garment.estTempHighC !== undefined) {
    return { lowC: garment.estTempLowC, highC: garment.estTempHighC };
  }
  return estimateTempRange({
    category: garment.category,
    layer: normalized.layer,
    weight: normalized.weight,
    windResistant: normalized.windResistant,
  });
}

/**
 * Everything §AH collects about colour, as one group.
 *
 * Grouped rather than inlined because they *are* a group — a colourway,
 * the name it maps to, the exact shade, and how much the piece is built to
 * be seen — and because four more `orSqlNull` lines in the middle of
 * `garmentRowValues` made one half of that literal a clone of the other
 * half. Naming the group is the better answer to that than a suppression.
 *
 * All four are independent: a runner can give the colourway without the
 * name, the name without the shade, and the visibility without either.
 * `orSqlNull` is what lets clearing one on an edit actually clear it —
 * drizzle drops an `undefined` set-value, so the column would keep what it
 * had.
 */
function colorColumns(garment: Garment) {
  return {
    color: orSqlNull(garment.color),
    colorName: orSqlNull(garment.colorName),
    colorHex: orSqlNull(garment.colorHex),
    visibilityLevel: orSqlNull(garment.visibilityLevel),
  };
}

/** Shared insert/update column values — every write path builds the row
 * exactly the same way from a validated Garment. */
function garmentRowValues(garment: Garment) {
  const normalized = normalizeAttributes(garment);
  const estRange = estimateForGarment(garment, normalized);
  return {
    category: garment.category,
    // Not in normalizeAttributes: that flattens attributes that only *some*
    // variants declare, and every variant declares `type`.
    type: orSqlNull(garment.type),
    layer: orSqlNull(normalized.layer),
    weight: orSqlNull(normalized.weight),
    fabric: orSqlNull(normalized.fabric),
    windResistant: boolToSqlValue(normalized.windResistant),
    waterResistant: boolToSqlValue(normalized.waterResistant),
    estTempLowC: orSqlNull(estRange?.lowC),
    estTempHighC: orSqlNull(estRange?.highC),
    brand: orSqlNull(garment.brand),
    name: garment.name,
    size: orSqlNull(garment.size),
    ...colorColumns(garment),
    productUrl: orSqlNull(garment.productUrl),
    productId: orSqlNull(garment.productId),
    // The runner's choice (design 369 §4), so an edit that leaves it at
    // none clears it.
    gender: orSqlNull(garment.gender),
  };
}

// ---- CRUD -------------------------------------------------------------

export async function getOwnedItem(
  db: Db,
  userId: string,
  itemId: string,
): Promise<WardrobeItemRow> {
  const [row] = await db
    .select()
    .from(wardrobeItems)
    .where(ownedBy(wardrobeItems, { id: itemId, userId }))
    .limit(1);
  if (!row) throw itemNotFound();
  return row;
}

/**
 * What a garment that is not there, or not the runner's, answers: the
 * same words for both, so one cannot be told from the other.
 */
export function itemNotFound(): NotFoundError {
  return new NotFoundError("Item not found.");
}

/**
 * Refuses a product link pointing at a denylisted domain (packet §3).
 *
 * Checked on the way in rather than filtered on the way out: a link that
 * is already stored is one already rendered to someone, and a denylist
 * that only hides things leaves the row there for the next reader of the
 * raw data.
 *
 * **A field issue, not a failure** (round 43 #93): it carries the
 * `{ issues: [{ path, message }] }` shape `useFormSubmit` lands on a
 * field, so F marks the link and keeps every other value, where a bare
 * `Error` read as "We had a problem on our end". The code is what carries the issues
 * across the server function's response (`lib/field-refusal`): without it
 * the framework sends the message alone, and F showed exactly that
 * failure for every denied link until R-176 (design 171).
 */
export class DeniedLinkError extends Error {
  readonly code = FIELD_REFUSAL_CODE;
  readonly issues: FieldRefusalOnTheWire["issues"];

  constructor() {
    super(DENIED_LINK);
    this.issues = [{ path: ["productUrl"], message: DENIED_LINK }];
  }
}

async function assertLinkAllowed(garment: Garment): Promise<void> {
  if (await isDeniedLink(garment.productUrl)) throw new DeniedLinkError();
}

export async function createItem(
  db: PrimaryCoreDb,
  userId: string,
  garment: Garment,
  origin: ItemOrigin = "manual",
  idempotencyKey?: string,
): Promise<WardrobeItemRow> {
  await assertLinkAllowed(garment);
  if (idempotencyKey === undefined) {
    return insertedItem(db, userId, garment, origin);
  }
  // Add-a-piece is the highest-traffic form in the product, and a
  // double-click, a browser POST replay and a retry over a flaky
  // connection are indistinguishable from someone genuinely adding two of
  // the same shirt (law 8b). A key that already made a piece answers it,
  // and its row outlives the piece (#1409, design 325), so a late copy
  // after a Delete makes nothing.
  const answered = await keyedItem(db, userId, idempotencyKey);
  if (answered !== undefined) return answered;
  const keyed = { userId, kind: "garment", key: idempotencyKey } as const;
  const id = newUlid();
  const made = await runGuarded(db, [
    // First, so a copy of this press racing past the read above finds the
    // key taken and makes nothing.
    ...guarded(
      db,
      keyRow(db, { ...keyed, targetId: id, while: sql`1` }),
      "garment-key",
    ),
    db.insert(wardrobeItems).values(
      itemValues(userId, garment, origin, {
        id,
        idempotencyKey,
      }),
    ),
  ]);
  return made.ok
    ? getOwnedItem(db, userId, id)
    : await answeredBy(db, userId, await keyedTarget(db, keyed));
}

/**
A piece with no key: every call makes one.
*/
async function insertedItem(
  db: PrimaryCoreDb,
  userId: string,
  garment: Garment,
  origin: ItemOrigin,
): Promise<WardrobeItemRow> {
  const id = newUlid();
  await db
    .insert(wardrobeItems)
    .values(itemValues(userId, garment, origin, { id }));
  return getOwnedItem(db, userId, id);
}

/**
A new piece's columns.
*/
function itemValues(
  userId: string,
  garment: Garment,
  origin: ItemOrigin,
  made: Readonly<{ id: string; idempotencyKey?: string }>,
) {
  return {
    ...made,
    userId,
    ...garmentRowValues(garment),
    origin,
    retired: false,
    visibility: "ok" as const,
    createdAt: nowSeconds(),
  };
}

/**
 * The piece a key made, for a press that repeats it: refused when the
 * piece has gone since (`answeredRow`).
 */
export async function answeredBy(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string | undefined,
): Promise<WardrobeItemRow> {
  return answeredRow(db, wardrobeItems, userId, itemId);
}

/**
 * The runner's piece a save's key made, if one has (`keyedRow`).
 */
export async function keyedItem(
  db: PrimaryCoreDb,
  userId: string,
  idempotencyKey: string,
): Promise<WardrobeItemRow | undefined> {
  return keyedRow(db, wardrobeItems, {
    userId,
    kind: "garment",
    key: idempotencyKey,
  });
}

/**
 * The ownership predicate, once. It was written out at six call sites; a
 * single one of them forgetting the `userId` clause is a cross-account
 * write, so it is not a phrase worth retyping.
 */
/**
 * Equivalent mutant either way: `inArray` would not match a null, so the
 * defaults come back the same with or without this. Dropping the nulls is
 * what keeps the `IN` list the size of the real work.
 */
function isLinked(productId: string | null): productId is string {
  // Stryker disable next-line ConditionalExpression
  return productId !== null;
}

function ownedItemWhere(userId: string, itemId: string) {
  return ownedBy(wardrobeItems, { id: itemId, userId });
}

/**
 * Every owner-scoped mutation is the same three steps — prove ownership,
 * apply, re-read — differing only in what gets set. updateItem, retireItem
 * and unretireItem were three copies of it.
 */
export async function updateOwnedItem(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
  values: SQLiteUpdateSetSource<typeof wardrobeItems>,
): Promise<WardrobeItemRow> {
  await getOwnedItem(db, userId, itemId);
  await db
    .update(wardrobeItems)
    .set(values)
    .where(ownedItemWhere(userId, itemId));
  return getOwnedItem(db, userId, itemId);
}

export async function updateItem(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
  garment: Garment,
): Promise<WardrobeItemRow> {
  await assertLinkAllowed(garment);
  return updateOwnedItem(db, userId, itemId, garmentRowValues(garment));
}

/**
 * An Add as the server function makes it: a key that already made a
 * piece is answered (or refused, the piece gone) before any shared row is
 * resolved, so a late copy publishes no brand or product for a piece that
 * is not there; then the product is resolved and the piece written.
 */
export async function createItemWithProduct(
  db: PrimaryCoreDb,
  userId: string,
  submitted: Garment,
  idempotencyKey: string,
): Promise<WardrobeItemRow> {
  const answered = await keyedItem(db, userId, idempotencyKey);
  if (answered !== undefined) return answered;
  const garment = await withResolvedProduct(db, submitted, userId, {
    idempotencyKey,
  });
  return createItem(db, userId, garment, "manual", idempotencyKey);
}

/**
 * An edit as the server function makes it: the garment is read as the
 * runner's first, so an id that is not theirs is not found before any
 * shared row is resolved, then the product is resolved as a save's is
 * (`withResolvedProduct`), then the row is written.
 */
export async function updateItemWithProduct(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
  submitted: Garment,
): Promise<WardrobeItemRow> {
  const row = await getOwnedItem(db, userId, itemId);
  const garment = await resolvedProduct(db, submitted, userId, {
    save: { garmentId: itemId },
    edited: row,
  });
  return updateItem(db, userId, itemId, garment);
}

/**
 * Retire, with its date in the same write — round 22's `[RETIRED SEP 12]`.
 * One statement, so the flag and the date can never disagree.
 */
export async function retireItem(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
): Promise<WardrobeItemRow> {
  return updateOwnedItem(db, userId, itemId, {
    retired: true,
    retiredAt: nowSeconds(),
  });
}

/**
Unretire, clearing the date with the flag.
*/
export async function unretireItem(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
): Promise<WardrobeItemRow> {
  return updateOwnedItem(db, userId, itemId, {
    retired: false,
    retiredAt: sql`NULL`,
  });
}

/**
 * Delete a garment, whatever it was worn on (owner's ruling on task 122:
 * Retire stays the recommended action, Delete is offered beside it).
 *
 * **Entries and verdicts stay.** The piece leaves the kit of every run it
 * was on — its `outfit_entry_items` rows go — and the garment row goes,
 * in one `db.batch()`: a failure between the two would leave kit rows
 * naming a garment that no longer exists, or a garment whose history was
 * half erased. `outfit_entry_items` has no foreign key to cascade, which
 * is why the first statement exists.
 *
 * **Then the photo, through the outbox** (law 8c). The batch also writes
 * an `outbox` row owing the garment's R2 prefix a delete, so the rows and
 * the debt land together or not at all: a failed batch leaves the garment
 * and its photo whole, and a committed one always leaves the bytes owed.
 * The fast path clears them straight after; if R2 fails, the Delete has
 * still succeeded and the daily drainer finishes it (law 5). Proving
 * ownership later needs no row: the prefix is built from the signed-in
 * runner's own id, so a cleanup can only ever reach their objects.
 */
export async function deleteItem(
  db: PrimaryCoreDb,
  userId: string,
  itemId: string,
): Promise<void> {
  await getOwnedItem(db, userId, itemId);
  const debt = oweOutbox({ kind: "photo_delete", payload: { userId, itemId } });
  // Reached through this runner's entries rather than by `item_id` alone:
  // the only index on the table is (entry_id, item_id), so an item-only
  // filter would scan every runner's kit rows. `entries_user_created`
  // finds the entries, and the pair index finds each row.
  const ownEntries = db
    .select({ id: outfitEntries.id })
    .from(outfitEntries)
    .where(eq(outfitEntries.userId, userId));
  const inOwnKits = and(
    inArray(outfitEntryItems.entryId, ownEntries),
    eq(outfitEntryItems.itemId, itemId),
  );
  await db.batch([
    // batch-unguarded -- a garment in no kit has no rows here, and nothing
    // after this reads them
    db.delete(outfitEntryItems).where(inOwnKits),
    // Kept under review (design 232), asked in the batch.
    ...withdrawnGarmentUnderReview(db, userId, itemId),
    ...garmentPhotoForgotten(db, userId, itemId),
    // The piece's key outlives it (design 325), so a late copy of its Add
    // makes nothing. Before the row goes.
    garmentKeyKept(db, { userId, itemId }),
    // batch-unguarded -- a miss is the runner's own second Delete, landing
    // after the first took the garment: the kit rows, the review and the photo
    // debt beside it are the first one's again
    db.delete(wardrobeItems).where(ownedItemWhere(userId, itemId)),
    outboxInsert(db, debt),
  ]);
  await settleOutbox(db, debt, storageHandlers);
}

// ---- UI groups -----------------------------------------------------------
//
// The group table moved to lib/contracts.ts: the feed's kit picker groups by
// the same table and had written its own copy.

// ---- Product-default merge (docs/contracts.md: garment columns override) --

export interface EffectiveAttributes {
  weight: Weight | undefined;
  fabric: Fabric | undefined;
  windResistant: boolean | undefined;
  waterResistant: boolean | undefined;
}

export function mergeWithProductDefaults(
  item: WardrobeItemRow,
  defaults: ProductAttributeDefaults | undefined,
): EffectiveAttributes {
  return {
    weight: item.weight ?? defaults?.weight ?? undefined,
    fabric: item.fabric ?? defaults?.fabric ?? undefined,
    windResistant: statedFlag(item.windResistant) ?? defaults?.windResistant,
    waterResistant: statedFlag(item.waterResistant) ?? defaults?.waterResistant,
  };
}

export function effectiveTempRange(
  item: WardrobeItemRow,
  effective: EffectiveAttributes,
): TempRange | undefined {
  if (item.estTempLowC !== null && item.estTempHighC !== null) {
    return { lowC: item.estTempLowC, highC: item.estTempHighC };
  }
  return estimateTempRange({
    category: item.category,
    layer: item.layer ?? undefined,
    weight: effective.weight,
    windResistant: effective.windResistant,
  });
}

// ---- Performance (D-27 filters; per-item verdict summary) ------------------

export interface PerformanceSummary {
  /**
   * Runs this piece was worn on, verdict or not — the count the retire and
   * delete sheets name ("Its 14 runs and verdicts stay"), and the one
   * pairs-with waits on.
   */
  runCount: number;
  verdictCount: number;
  dialedCount: number;
  /**
   * Judged runs off one way or the other — the kit ran warm (a verdict
   * above dialed) or cold (below): board C's RETIRE? asks for three the
   * same way (`badges.ts`).
   */
  warmCount: number;
  coldCount: number;
  lastWornAt: number | undefined;
  mileageM: number;
}

/**
One "pairs with" chip: the other piece, and how many dialed runs they share.
*/
export interface PairWith {
  itemId: string;
  count: number;
}

export interface ItemPerformance {
  summary: PerformanceSummary;
  buckets: PerformanceBucket[];
  pairsWith: PairWith[];
}

export function classifyPerformance(
  summary: PerformanceSummary,
  nowSeconds: number,
): PerformanceBucket[] {
  const buckets: PerformanceBucket[] = [];
  if (summary.verdictCount === 0) buckets.push("untested");
  if (
    summary.verdictCount >= 3 &&
    summary.dialedCount / summary.verdictCount >= 0.6
  ) {
    buckets.push("most_dialed");
  }
  if (summary.verdictCount >= 2 && summary.dialedCount === 0) {
    buckets.push("never_worked");
  }
  const { lastWornAt } = summary;
  // Equivalent mutant on the `undefined` check: an item that was never worn
  // gives `NaN` seconds, and `NaN > anything` is already false. It is here
  // so the line reads as arithmetic rather than as a comparison against a
  // missing value.
  // Block pair, not `next-line`: prettier wraps this condition across
  // three lines and the directive only ever covered the `if (`.
  // Stryker disable ConditionalExpression
  if (
    lastWornAt !== undefined &&
    nowSeconds - lastWornAt > RETIRE_CANDIDATE_S
  ) {
    buckets.push("retire_candidate");
  }
  // Stryker restore ConditionalExpression
  return buckets;
}

export interface EntryItemRow {
  entryId: string;
  itemId: string;
  /**
  When the run was, not when its kit was logged (#2071).
  */
  wornAt: number;
  verdict: number | null;
  distanceM: number;
  /**
  Whether the worn piece is retired now — it may be worn, never suggested.
  */
  retired: boolean;
}

async function fetchUserEntryItemRows(
  db: Db,
  userId: string,
): Promise<EntryItemRow[]> {
  return (
    db
      .select({
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; fetchUserEntryItemRows reads a runner's worn items with each run's verdict and distance and the item's retired flag
        entryId: outfitEntries.id,
        itemId: outfitEntryItems.itemId,
        wornAt: runs.startedAt,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; fetchUserEntryItemRows reads a runner's worn items with each run's verdict and distance and the item's retired flag
        verdict: outfitEntries.verdict,
        distanceM: runs.distanceM,
        retired: wardrobeItems.retired,
      })
      .from(outfitEntries)
      .innerJoin(
        outfitEntryItems,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; fetchUserEntryItemRows reads a runner's worn items with each run's verdict and distance and the item's retired flag
        eq(outfitEntryItems.entryId, outfitEntries.id),
      )
      .innerJoin(runs, eq(runs.id, outfitEntries.runId))
      // By primary key, so it costs a lookup per row and scans nothing. The
      // retired flag has to come back rather than filter here: a retired
      // piece still has its own history to show (WORKED AT, its mileage),
      // it just never takes a pairs-with slot from a piece still in use.
      .innerJoin(wardrobeItems, eq(wardrobeItems.id, outfitEntryItems.itemId))
      .where(eq(outfitEntries.userId, userId))
  );
}

/**
A judged run, into the piece's counts: dialed, or off warm or cold.
*/
function countVerdict(summary: PerformanceSummary, verdict: number): void {
  summary.verdictCount += 1;
  // Three checks, not an else-chain: each reads its own side of 0, so
  // none rests on another having gone first.
  if (verdict === 0) summary.dialedCount += 1;
  if (verdict > 0) summary.warmCount += 1;
  if (verdict < 0) summary.coldCount += 1;
}

/**
 * Groups the flat entry/item rows into per-item summaries and, alongside,
 * the per-entry item lists of the **dialed** runs, which is what
 * co-occurrence counts.
 *
 * Dialed only, because round 22 titles the list "PAIRS WITH · WHEN
 * DIALED": two pieces worn together on a run that went wrong are not a
 * pairing anybody should repeat.
 */
export function summarizeByItem(rows: EntryItemRow[]): {
  summaries: Map<string, PerformanceSummary>;
  dialedKits: Map<string, string[]>;
} {
  const summaries = new Map<string, PerformanceSummary>();
  const dialedKits = new Map<string, string[]>();

  for (const row of rows) {
    const summary = summaries.get(row.itemId) ?? {
      runCount: 0,
      verdictCount: 0,
      dialedCount: 0,
      warmCount: 0,
      coldCount: 0,
      lastWornAt: undefined,
      mileageM: 0,
    };
    summary.runCount += 1;
    if (row.verdict !== null) countVerdict(summary, row.verdict);
    summary.lastWornAt =
      summary.lastWornAt === undefined
        ? row.wornAt
        : Math.max(summary.lastWornAt, row.wornAt);
    summary.mileageM += row.distanceM;
    summaries.set(row.itemId, summary);

    // A retired piece is left out of the kits a pairing is read from, so it
    // is never offered as something to wear with another.
    if (row.verdict !== 0 || row.retired) continue;
    const items = dialedKits.get(row.entryId) ?? [];
    items.push(row.itemId);
    dialedKits.set(row.entryId, items);
  }

  return { summaries, dialedKits };
}

/** Co-occurrence counts per item, from the per-entry item lists. Isolated in
 * its own function so the inner pairwise loop's `continue` never nests
 * inside a caller's loop (unicorn/no-break-in-nested-loop). */
export function buildCoOccurrence(
  entryItems: Map<string, string[]>,
): Map<string, Map<string, number>> {
  const coOccurrence = new Map<string, Map<string, number>>();
  for (const itemIds of entryItems.values()) {
    addPairCounts(coOccurrence, itemIds);
  }
  return coOccurrence;
}

function addPairCounts(
  coOccurrence: Map<string, Map<string, number>>,
  itemIds: string[],
): void {
  for (const itemId of itemIds) {
    const others = itemIds.filter((otherId) => otherId !== itemId);
    for (const otherId of others) {
      const counts = coOccurrence.get(itemId) ?? new Map<string, number>();
      counts.set(otherId, (counts.get(otherId) ?? 0) + 1);
      coOccurrence.set(itemId, counts);
    }
  }
}

/**
 * Top `limit` co-occurring items by count, with the count — the chip says
 * it ("BANDIT 5" SPLIT · 6"). The selection itself is `lib/top-by-count` —
 * the profile's "most worn" is the same one, and both had their own loop.
 */
export function topPairs(
  counts: Map<string, number>,
  limit: number,
): PairWith[] {
  return topByCount(counts, limit).map(([itemId, count]) => ({
    itemId,
    count,
  }));
}

/**
 * Round 22, Y: *"Pairs with lists up to three, by co-dialed count, and is
 * absent under 3 runs."* Under three runs a pairing is one outing, and a
 * suggestion drawn from one outing is a coincidence with a label on it.
 */
const PAIRS_WITH_LIMIT = 3;
const PAIRS_WITH_MIN_RUNS = 3;

/**
The pairs a piece shows, or none while it has too few runs to have any.
*/
export function pairsFor(
  summary: PerformanceSummary,
  counts: Map<string, number> | undefined,
): PairWith[] {
  return summary.runCount < PAIRS_WITH_MIN_RUNS
    ? []
    : topPairs(counts ?? new Map<string, number>(), PAIRS_WITH_LIMIT);
}

/**
 * One index-covered scan of the user's whole logging history, aggregated in
 * memory (small per-user scale at launch) into per-item verdict/mileage/
 * pairs-with stats. Reused by both the closet list (performance filter) and
 * garment detail (verdict summary + mileage + "pairs with").
 */
export async function computeUserPerformance(
  db: Db,
  userId: string,
): Promise<Map<string, ItemPerformance>> {
  const rows = await fetchUserEntryItemRows(db, userId);
  const { summaries, dialedKits } = summarizeByItem(rows);
  const coOccurrence = buildCoOccurrence(dialedKits);

  const now = nowSeconds();
  const result = new Map<string, ItemPerformance>();
  for (const [itemId, summary] of summaries) {
    result.set(itemId, {
      summary,
      buckets: classifyPerformance(summary, now),
      pairsWith: pairsFor(summary, coOccurrence.get(itemId)),
    });
  }
  return result;
}

// ---- Closet list (screen C) ------------------------------------------------

export interface ClosetFilters {
  category?: WardrobeItemRow["category"] | undefined;
  minTempC?: number | undefined;
  maxTempC?: number | undefined;
  windResistant?: boolean | undefined;
  waterResistant?: boolean | undefined;
  performance?: PerformanceBucket | undefined;
  includeRetired?: boolean | undefined;
}

export interface ClosetItemView {
  item: WardrobeItemRow;
  isGeneric: boolean;
  uiGroup: UiGroup;
  effective: EffectiveAttributes;
  tempRange: TempRange | undefined;
  performance: ItemPerformance | undefined;
  /**
   * Whether the piece's link is still being read (Design 390.2): saved
   * mid-read, its tile reads [READING] until the read is done.
   */
  reading: boolean;
}

export interface ClosetListing {
  items: ClosetItemView[];
  totalCount: number;
}

export function shouldIncludeByConditionFilters(
  effective: EffectiveAttributes,
  filters: ClosetFilters,
): boolean {
  return (
    (filters.windResistant === undefined ||
      effective.windResistant === filters.windResistant) &&
    (filters.waterResistant === undefined ||
      effective.waterResistant === filters.waterResistant)
  );
}

export function toItemView(
  row: WardrobeItemRow,
  defaults: ProductAttributeDefaults | undefined,
  performance: ItemPerformance | undefined,
): Omit<ClosetItemView, "reading"> {
  const effective = mergeWithProductDefaults(row, defaults);
  return {
    item: row,
    isGeneric: row.productId === null,
    uiGroup: uiGroupFor(row.category, row.layer),
    effective,
    tempRange: effectiveTempRange(row, effective),
    performance,
  };
}

export function shouldIncludeByPerformanceFilter(
  view: ClosetItemView,
  filters: ClosetFilters,
): boolean {
  if (filters.performance === undefined) return true;
  const buckets = view.performance?.buckets ?? ["untested"];
  return buckets.includes(filters.performance);
}

/**
 * Rows as the closet shows them: each with its product's defaults merged
 * in, its working range, its record, and whether its link is still being
 * read. One read of the defaults for every linked product, one of the
 * runner's history and one of the reads, however many rows.
 * Shared by C's listing and F's "Already in your closet".
 */
export async function viewsOf(
  db: Db,
  userId: string,
  rows: readonly WardrobeItemRow[],
): Promise<ClosetItemView[]> {
  const productIds = linkedProductIdsOf(rows);
  const [defaultsByProduct, performanceByItem, reading] = await Promise.all([
    getProductAttributeDefaultsBulk(db, productIds),
    computeUserPerformance(db, userId),
    readingProductIds(db, productIds),
  ]);
  return rows.map((row) => ({
    ...toItemView(
      row,
      defaultsOfRow(defaultsByProduct, row),
      performanceByItem.get(row.id),
    ),
    reading: reading.has(row.productId),
  }));
}

/**
 * The products a closet's rows link to, each once.
 */
export function linkedProductIdsOf(rows: readonly WardrobeItemRow[]): string[] {
  // Stryker disable next-line MethodExpression
  const linked = rows.map((row) => row.productId).filter(isLinked);
  return [...new Set(linked)];
}

export function defaultsOfRow(
  defaultsByProduct: ReadonlyMap<string, ProductAttributeDefaults>,
  row: WardrobeItemRow,
): ProductAttributeDefaults | undefined {
  // Equivalent mutant: `Map#get` of a null key answers undefined, so
  // both arms agree. The check says the intent — an unlinked item has
  // no defaults to look up — rather than relying on that.
  // Stryker disable next-line ConditionalExpression
  return row.productId === null
    ? undefined
    : defaultsByProduct.get(row.productId);
}

/**
 * The runner's garments in the order they were added, unretired unless
 * asked, of one category if asked.
 */
export function closetRows(
  db: Db,
  userId: string,
  filters: Pick<ClosetFilters, "category" | "includeRetired">,
): Promise<WardrobeItemRow[]> {
  return (
    db
      .select()
      .from(wardrobeItems)
      .where(
        and(
          eq(wardrobeItems.userId, userId),
          filters.includeRetired ? undefined : eq(wardrobeItems.retired, false),
          filters.category
            ? eq(wardrobeItems.category, filters.category)
            : undefined,
        ),
      )
      // The order they were added. Unsaid, it was whichever index the
      // planner read: a tap list's keys (`<key>:<slug>`) listed its pieces
      // alphabetically, and P2.5 offers them in this order.
      .orderBy(sql`${wardrobeItems}.rowid`)
  );
}

/**
 * A piece's own page. No `reading`: [READING] is the closet tile's (390.2).
 */
export interface ItemDetail extends Omit<ClosetItemView, "reading"> {
  productDefaults: ProductAttributeDefaults | undefined;
  /**
   * Design round 10 §AG. Read here and not in `listItems`, because the
   * block is garment-detail only and a list that holds the text is one
   * `.map` from rendering it.
   */
  composition: ProductComposition | undefined;
  /**
   * The garment's link if it may still be shown, what enrichment made of
   * it, and the site its specs came from (design 163, round 43 #94–95).
   */
  linkDetail: LinkDetail;
}

export async function getItemDetail(
  db: Db,
  userId: string,
  itemId: string,
): Promise<ItemDetail> {
  const item = await getOwnedItem(db, userId, itemId);
  const [product, performanceByItem] = await Promise.all([
    // Equivalent mutant: looking a null product up answers undefined
    // anyway. The check says the intent — an unlinked item has no defaults
    // — and saves the query.
    // Stryker disable next-line ConditionalExpression
    item.productId === null
      ? Promise.resolve(undefined)
      : getProductForDetail(db, item.productId),
    computeUserPerformance(db, userId),
  ]);
  // One read for both, because §AG's composition and the attribute
  // defaults are the same row asked for by the same id — two calls were
  // two round trips and a second copy of the branch above.
  const productDefaults = product?.defaults;
  const view = toItemView(
    item,
    productDefaults,
    performanceByItem.get(item.id),
  );
  const linkDetail = await linkDetailOf(db, item, product?.extraction);
  return {
    ...view,
    productDefaults,
    composition: product?.composition,
    linkDetail,
  };
}

/**
 * Cross-user pairs-with resolution (garment detail's "pairs with" chips need
 * the paired items' names, not just ids) — small, id-scoped lookup so it
 * never needs a wardrobe_items(id) index beyond the primary key.
 */
export async function getItemsByIds(
  db: Db,
  userId: string,
  itemIds: string[],
): Promise<WardrobeItemRow[]> {
  // Equivalent mutant: an empty `inArray` matches nothing, so the query
  // would answer with the same empty list. The return saves the query.
  // Stryker disable next-line ConditionalExpression
  return itemIds.length === 0
    ? []
    : db
        .select()
        .from(wardrobeItems)
        .where(
          and(
            eq(wardrobeItems.userId, userId),
            inArray(wardrobeItems.id, itemIds),
          ),
        );
}

/**
One "pairs with" chip, named: the other piece, and the dialed runs shared.
*/
export interface PairedItem {
  item: WardrobeItemRow;
  count: number;
}

/**
 * Whether the shared catalogue can take a brand and a name at all: both
 * normalize to something ("?" does not).
 */
export function isCatalogueName(brand: string, name: string): boolean {
  return normalizeIdentity(brand) !== "" && normalizeIdentity(name) !== "";
}

/**
 * The count on the shared brand and product rows a runner's saves make
 * (`shared-row-runner`, `NEW_SHARED_ROWS_PER_RUNNER_PER_DAY` a day).
 *
 * Every writer of a shared row in this module asks it before
 * `createOrGetBrand` or `resolveProduct` runs: a save, the naming step and
 * the link a confirmation owes. It spends one count for each new row the
 * brand and (when given) the model would make, so a row that already
 * exists costs nothing, and the first refused count refuses the whole.
 * Past the count the caller makes no shared row and the garment keeps
 * what was typed (law 5). Two saves racing on one new name can each spend
 * a count.
 */
export async function claimSharedRows(
  db: Db,
  userId: string,
  brand: string,
  model?: string,
  gender?: ProductGender,
): Promise<SendClaim> {
  const rows = await newRowsFor(db, brand, model, gender);
  let claim: SendClaim = { isAllowed: true };
  for (let spent = 0; spent < rows && claim.isAllowed; spent += 1) {
    claim = await claimLimit(db, "shared-row-runner", userId);
  }
  return claim;
}

/**
 * Attaches a canonical product to a garment, at the write site.
 *
 * A garment is ideally a *product* — "Janji Rover Half-Zip", not "a long
 * sleeve" (D-27) — so a brand and a name together resolve (create-if-
 * missing) a product row, link `product_id`, and bring the product's type
 * with them. Design's Z screen: the type "came with the match, from the
 * product record — it was never a question". Since D-75 F asks it too,
 * so the product's type fills in only where the runner left it unanswered.
 *
 * This ran in the browser first, once per route, which meant two round
 * trips and a rule a caller could simply not call. Here it runs wherever a
 * garment is written, so it cannot be skipped and the client is one
 * request lighter. The link itself is `productLinkFor`'s.
 *
 * **The product is only ever the server's answer** (SA-L04): whatever
 * `productId` the submission carried is dropped first, so a garment with
 * no brand, no name or an unconfirmed owner saves with none.
 *
 * **An edit that leaves the name alone keeps its product** (#2277):
 * `edited` is the row as it stands, and its product stays while the edit
 * names the piece as the row does (`keptProductId`).
 */
export async function withResolvedProduct(
  db: PrimaryCoreDb,
  submitted: Garment,
  createdBy: string,
  save?: SaveKey,
): Promise<Garment> {
  return resolvedProduct(db, submitted, createdBy, { save });
}

/**
`withResolvedProduct` for a save (`save`) and for an edit of `edited`.
*/
async function resolvedProduct(
  db: PrimaryCoreDb,
  submitted: Garment,
  createdBy: string,
  { save, edited }: { save: SaveKey | undefined; edited?: NamedRow },
): Promise<Garment> {
  const garment = garmentSchema.parse({ ...submitted, productId: undefined });
  const brand = garment.brand ?? "";
  // No brand or no name links nothing. Products are shared rows (D-26), so
  // an unconfirmed runner makes none (design 133, decision D-113 Q1): the
  // garment saves with what was typed and no product, and confirming owes
  // the link (`linkTypedGarments`). Nor does a listed word, ever (design 232),
  // in the name as typed or as the product would be made under it.
  // A name the catalogue cannot take ("?") saves as typed too.
  if (
    !isCatalogueName(brand, garment.name) ||
    isListedName(brand) ||
    isListedProductName(brand, garment.name) ||
    (await isUnconfirmed(db, createdBy))
  ) {
    return garment;
  }
  // The save's own refusal, asked before the shared product can take the
  // link as its source: a refused link is never a product's source page.
  await assertLinkAllowed(garment);
  const link = await productLinkFor(
    db,
    {
      brand,
      name: garment.name,
      productUrl: garment.productUrl,
      category: garment.category,
      gender: garment.gender,
      linked: keptProductId(edited, garment, brand),
    },
    createdBy,
    save,
  );
  // Past the runner's day's count of new shared rows the link has no
  // product, so the garment saves as typed. The product lends its type
  // only to a garment the runner gave none: F asks the type now (D-75),
  // and what a runner enters is the floor.
  return garmentSchema.parse({
    ...garment,
    productId: link.productId,
    ...(garment.type === undefined &&
      link.type !== undefined && { type: link.type }),
  });
}

/**
What an edit's row says the piece is, and the product it links.
*/
type NamedRow = Pick<
  WardrobeItemRow,
  "brand" | "name" | "gender" | "productId"
>;

/**
Whether a stored name and a typed one are one name to the catalogue.
*/
function isSameIdentity(stored: string | null, typed: string): boolean {
  return (
    stored !== null && normalizeIdentity(stored) === normalizeIdentity(typed)
  );
}

/**
 * The product an edit keeps (#2277): the one the row links, while the
 * edit gives the piece the brand, the name and the cut the row has. The
 * name on a garment is the runner's own, and the shared product's can
 * change under it (a brand's page, a Desk correction), so resolving the
 * unchanged name again would make a second product under the old one
 * and move the piece to it. An edit that renames the piece, or changes
 * its cut, resolves as a save does.
 */
function keptProductId(
  row: NamedRow | undefined,
  garment: Garment,
  brand: string,
): string | undefined {
  if (row === undefined) return undefined;
  const isNamedAsItWas =
    isSameIdentity(row.brand, brand) &&
    isSameIdentity(row.name, garment.name) &&
    (row.gender ?? undefined) === (garment.gender ?? undefined);
  return isNamedAsItWas ? (row.productId ?? undefined) : undefined;
}

/**
What a garment links to: its product, and the type the product lends.
*/
export interface ProductLink {
  readonly productId: string;
  readonly type: string | undefined;
}

/**
 * A link refused because the runner's saves have made their day's count
 * of new shared rows (`claimSharedRows`): no row was made, and `until` is
 * when the count starts again, in epoch seconds.
 */
export interface OverSharedRows {
  readonly until: number;
  readonly productId?: undefined;
  readonly type?: undefined;
}

/**
 * What a typed brand and name link a garment to: the shared product,
 * found or made on the normalized pair (D-26), and the type it lends the
 * garment when that type belongs to the garment's category. One answer
 * for a save (`withResolvedProduct`) and for the link a confirmation owes
 * (`linkTypedGarments`), so the two cannot link differently.
 *
 * The paste path (107): a product with a URL and no extraction yet gets
 * one asked for. Here rather than in the server function for the same
 * reason the type inheritance is — it runs wherever a garment is linked,
 * so it cannot be skipped. A denied link is left out: the product is
 * linked without it, so it never becomes the product's source page. `enqueueEnrichment` never throws: enrichment
 * must not be able to fail the save that asked for it (law 5), and the
 * row it leaves behind is what the retry cron re-drives.
 *
 * **Counted** (`claimSharedRows`): the new shared rows the link would make
 * are counted before any is written, and past the runner's day's count
 * the answer is `OverSharedRows` and nothing is made.
 *
 * The type is validated against the garment's category rather than
 * trusted: a product row could carry a type belonging to another category,
 * and the whole save would fail rather than a bad hint being ignored.
 *
 * `save` names the save, the garment an edit changes or the key a create
 * carries, so the save logs one match decision (`resolveProduct`).
 */
export async function productLinkFor(
  db: PrimaryCoreDb,
  typed: Readonly<{
    brand: string;
    name: string;
    productUrl: string | null | undefined;
    category: Garment["category"];
    /**
The runner's choice (design 369 §4); null or undefined is none.
*/
    gender: ProductGender | null | undefined;
    /**
     * The product the garment links already, kept by an edit that leaves
     * its name alone (`keptProductId`): it makes no row, so it is not
     * counted, and it is not matched again.
     */
    linked?: string | undefined;
  }>,
  createdBy: string,
  save?: SaveKey,
): Promise<ProductLink | OverSharedRows> {
  const link = typed.productUrl ?? undefined;
  const allowedLink = (await isDeniedLink(link)) ? undefined : link;
  const kept =
    typed.linked === undefined
      ? undefined
      : await keptProduct(db, typed.linked, allowedLink);
  const product =
    kept ?? (await countedProduct(db, typed, allowedLink, createdBy, save));
  if ("until" in product) return product;
  // The link's read, when it was pasted first (design 318), else the
  // product's own enrichment.
  await enqueueEnrichment(
    db,
    product,
    createdBy,
    captureException,
    allowedLink,
  );
  const allowed: readonly string[] = garmentTypesFor(typed.category);
  // Equivalent mutant on the null check: `allowed.includes(null)` is already
  // false, so dropping it changes no answer. It is here because `includes`
  // takes a string.
  const type =
    // Stryker disable next-line ConditionalExpression
    product.type !== null && allowed.includes(product.type)
      ? product.type
      : undefined;
  return { productId: product.id, type };
}

type ProductRow = Awaited<ReturnType<typeof resolveProduct>>["product"];

/**
 * The product a typed brand and name find or make (`resolveProduct`),
 * counted first (`claimSharedRows`): past the runner's day's count the
 * answer is `OverSharedRows` and nothing is made.
 */
async function countedProduct(
  db: PrimaryCoreDb,
  typed: Readonly<{
    brand: string;
    name: string;
    gender: ProductGender | null | undefined;
  }>,
  sourceUrl: string | undefined,
  createdBy: string,
  save: SaveKey | undefined,
): Promise<ProductRow | OverSharedRows> {
  const gender = typed.gender ?? undefined;
  const claim = await claimSharedRows(
    db,
    createdBy,
    typed.brand,
    typed.name,
    gender,
  );
  if (!claim.isAllowed) return { until: claim.until };
  const { product } = await resolveProduct(db, {
    brandName: typed.brand,
    productName: typed.name,
    gender,
    sourceUrl,
    createdBy,
    save,
  });
  return product;
}
