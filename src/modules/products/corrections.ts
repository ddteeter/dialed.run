/**
 * Product corrections, the runner's side (D-163; round 48 #129). A runner
 * says one of a shared product's seven facts is wrong, from a garment they
 * own; the Desk's side is `./correction-queue`.
 */
import { and, asc, eq, sql } from "drizzle-orm";

import {
  productCorrections,
  products,
  wardrobeItems,
} from "../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../env";
import {
  CORRECTION_FIELD_NOT_ON_PIECE,
  correctionFieldsFor,
  type CorrectionField,
} from "../../lib/contracts/product-corrections";
import { domainOf } from "../../lib/domain";
import { ControlRefusal } from "../../lib/control-refusal";
import { NotFoundError } from "../../lib/errors";
import {
  FIELD_REFUSAL_CODE,
  type FieldRefusalOnTheWire,
} from "../../lib/field-refusal";
import { newUlid } from "../../lib/ids";
import { nowSeconds } from "../../lib/now";
import { orSqlNull } from "../../lib/sql/sql-null";
import { guarded, runGuarded } from "../../lib/sql/batch-guard";
import { keyRow, keyedTarget } from "../ops/create-keys";
import { isWithinRateLimit } from "../ops/limits";
import { deniedLinksOf } from "../safety/rules";
import {
  brandNameColumn,
  currentValues,
  productFactColumns,
} from "./correction-values";

/**
 * What the runner says is wrong, and the note they add.
 */
interface CorrectionSaid {
  field: CorrectionField;
  value: string;
  note?: string | undefined;
}

export interface CorrectionFiling extends CorrectionSaid {
  productId: string;
  garmentId: string;
  idempotencyKey: string;
}

/**
 * A field the garment's category does not have: weight on a shoe. A field
 * issue, so the sheet marks the field choice rather than reading "Our end
 * failed" (`lib/field-refusal`).
 */
export class FieldNotOnPieceError extends Error {
  readonly code = FIELD_REFUSAL_CODE;
  readonly issues: FieldRefusalOnTheWire["issues"];

  constructor() {
    super(CORRECTION_FIELD_NOT_ON_PIECE);
    this.issues = [{ path: ["field"], message: CORRECTION_FIELD_NOT_ON_PIECE }];
  }
}

/**
How many corrections one runner may file in a day (owner, 2026-11-21).
*/
export const CORRECTIONS_PER_DAY = 20;

/**
The sheet's sentence past the day's corrections.
*/
export const CORRECTION_LIMIT_REACHED = `That's ${String(CORRECTIONS_PER_DAY)} corrections today. You can send more tomorrow.`;

const DAY_S = 24 * 60 * 60;

/**
 * Files a correction, or replaces the one this runner has waiting on the
 * same product and field (R48·129e: one row, refiled date). Law 8b: a
 * repeat of the same key changes nothing. The key is kept in a row of its
 * own (#1407, design 325), since a refile replaces the waiting row's key:
 * a late copy of an earlier press then still finds its key, and never
 * files its older value over the newer one.
 *
 * The garment must be the runner's and be this product, read from the
 * primary because it authorizes the write; anything else is not found,
 * the same as a garment that does not exist. The field must be one the
 * garment's category has (`correctionFieldsFor`), which the sheet offers.
 */
export async function fileCorrection(
  userId: string,
  filing: CorrectionFiling,
): Promise<void> {
  const db = primaryCoreDb();
  const ownsGarment = and(
    eq(wardrobeItems.id, filing.garmentId),
    eq(wardrobeItems.userId, userId),
    eq(wardrobeItems.productId, filing.productId),
  );
  const sameKey = and(
    eq(productCorrections.userId, userId),
    eq(productCorrections.idempotencyKey, filing.idempotencyKey),
  );
  const keyed = {
    userId,
    kind: "correction",
    key: filing.idempotencyKey,
  } as const;
  if ((await keyedTarget(db, keyed)) !== undefined) return;
  // A key a filing before the deploy kept only on its row.
  const [owned, repeat] = await db.batch([
    db
      .select({ category: wardrobeItems.category })
      .from(wardrobeItems)
      .where(ownsGarment),
    db
      .select({ id: productCorrections.id })
      .from(productCorrections)
      .where(sameKey),
  ]);
  if (repeat.length > 0) return;
  const [garment] = owned;
  if (garment === undefined) throw new NotFoundError("Garment not found.");
  if (!correctionFieldsFor(garment.category).includes(filing.field)) {
    throw new FieldNotOnPieceError();
  }
  const now = nowSeconds();
  // One of the runner's day's corrections: after the repeat, ownership and
  // field checks, so a replayed key or a refused filing costs nothing.
  const isWithin = await isWithinRateLimit(
    db,
    "correction-runner",
    userId,
    CORRECTIONS_PER_DAY,
    DAY_S,
    now,
  );
  if (!isWithin) throw new ControlRefusal(CORRECTION_LIMIT_REACHED);
  const note = filing.note === "" ? undefined : filing.note;
  const refiled = {
    garmentId: filing.garmentId,
    value: filing.value,
    // A refile with no note clears the old one, so NULL rather than omitted.
    note: orSqlNull(note),
    createdAt: now,
  };
  // A miss on the key is a copy of this press that filed first: this one
  // is done, and writes nothing.
  await runGuarded(db, [
    ...guarded(
      db,
      keyRow(db, { ...keyed, targetId: filing.productId, while: sql`1` }),
      "correction-key",
    ),
    db
      .insert(productCorrections)
      .values({
        id: newUlid(),
        productId: filing.productId,
        userId,
        field: filing.field,
        idempotencyKey: filing.idempotencyKey,
        ...refiled,
      })
      .onConflictDoUpdate({
        target: [
          productCorrections.userId,
          productCorrections.productId,
          productCorrections.field,
        ],
        targetWhere: sql`${productCorrections.status} = 'waiting'`,
        // The waiting row keeps its first filing's key: one filed before
        // the deploy has no row of its own, and a refile's has one.
        set: refiled,
      }),
  ]);
}

/**
 * A runner's correction while it waits, for the sheet's line: "You sent
 * "{value}" for {field} on {date}. Sending again replaces it."
 */
export interface WaitingCorrection {
  field: CorrectionField;
  value: string;
  createdAt: number;
}

/**
 * What WRONG?'s sheet reads when it opens: the product as the sheet heads
 * it, what it says now per field ("It says Mid."), and this runner's own
 * waiting corrections on it.
 */
export interface CorrectionContext {
  brandName: string;
  productName: string;
  current: Partial<Record<CorrectionField, string>>;
  waiting: WaitingCorrection[];
}

export async function correctionContext(
  userId: string,
  productId: string,
): Promise<CorrectionContext> {
  const db = coreDb();
  const ownWaiting = and(
    eq(productCorrections.userId, userId),
    eq(productCorrections.productId, productId),
    eq(productCorrections.status, "waiting"),
  );
  const [product, waiting] = await db.batch([
    db
      .select({
        brandName: brandNameColumn(),
        ...productFactColumns(),
      })
      .from(products)
      .where(eq(products.id, productId)),
    db
      .select({
        field: productCorrections.field,
        value: productCorrections.value,
        createdAt: productCorrections.createdAt,
      })
      .from(productCorrections)
      .where(ownWaiting)
      .orderBy(asc(productCorrections.field)),
  ]);
  const [row] = product;
  if (row === undefined) throw new NotFoundError("Product not found.");
  const { link: pasted, ...facts } = currentValues(row);
  return {
    brandName: row.brandName,
    productName: row.name,
    current: { ...facts, ...(await linkAsShown(db, pasted)) },
    waiting,
  };
}

/**
 * SA-L02: the sheet quotes a shared product's link as the garment page
 * shows it, by its domain, and not at all when the denylist denies it.
 * The link is the first one any runner pasted, so its path and query are
 * theirs. The Desk's queue reads `currentValues` whole.
 */
async function linkAsShown(
  db: ReturnType<typeof coreDb>,
  pasted: string | undefined,
): Promise<{ link?: string }> {
  const denied = await deniedLinksOf(db, [pasted]);
  const domain = denied.has(String(pasted)) ? undefined : domainOf(pasted);
  return domain === undefined ? {} : { link: domain };
}
