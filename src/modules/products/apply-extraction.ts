import { and, eq, isNull, type SQL } from "drizzle-orm";
import { z } from "zod";

import type { PrimaryCoreDb } from "../../env";
import { products, type productSnapshots } from "../../db/schema-core";
import {
  EXTRACTED_TEXT_MAX,
  extractedProductSchema,
  garmentCategories,
  MAX_PRODUCT_LINK_LENGTH,
  validExtracted,
  type ExtractedProduct,
} from "../../lib/contracts";
import { textUpTo } from "../../lib/sized";

type ProductRow = typeof products.$inferSelect;
type Patch = Partial<typeof products.$inferInsert>;
type Rung = typeof productSnapshots.$inferInsert.rung;

/**
 * Write what the ladder found onto the product row — and never over what a
 * human wrote.
 *
 * **Precedence is derived, not stored** (design doc, decided 2). "Never
 * overwrite a field a human edited" needs one bit per column, and the row
 * has no such bit. Fill-only-what-is-null cannot stand in for it: a field a
 * human deliberately *cleared* looks identical to one nobody ever set, and
 * filling it puts the machine's answer back over a person's decision.
 *
 * So the row carries a ledger — `products.extracted` — of what enrichment
 * last **wrote** to each column, and the bit is the comparison:
 *
 * | column now      | ledger says we wrote | incoming | do                 |
 * | --------------- | -------------------- | -------- | ------------------ |
 * | null            | nothing              | value    | **fill**           |
 * | null            | something            | value    | keep — cleared     |
 * | = what we wrote | that                 | same     | nothing to do      |
 * | = what we wrote | that                 | new      | **refresh** — ours |
 * | ≠ what we wrote | anything             | value    | keep — edited      |
 * | anything        | anything             | absent   | nothing to say     |
 *
 * A column a human has touched stays theirs forever, because the ledger
 * still records what *we* wrote and the column will never equal it again.
 * That is the intended asymmetry: the ladder gets better, and a person's
 * correction still wins.
 *
 * **Compare-and-set, not read-then-write.** The read and the update are two
 * statements, and a person could edit between them. The update therefore
 * matches the ledger it read (`WHERE extracted = …`, or `IS NULL`) and each
 * column it is about to write as it read it, since the Desk's Apply writes
 * a column and not the ledger. A concurrent edit makes it match nothing and the call
 * throws instead of clobbering. The consumer's redelivery is the retry (law 3); the whole job
 * is idempotent on its snapshot, so re-running is cheap and safe.
 */

/**
 * The ledger: the ladder's full output (`found`, D-31's raw `extracted`
 * JSON — name, brand, image, and what no column has a home for, such as
 * the category hint, the product codes and the availability), the rung
 * that produced it, and `written`, which is the precedence record: the
 * value this module last put in each column, keyed by the column's field.
 * `page` is the address of the latest page that gave a value a column
 * holds.
 *
 * Parsed on the way back in, strictly. A ledger this module cannot read is
 * a ledger it cannot prove precedence against, and the safe answer to that
 * is to refuse to write — a throw the consumer records as a failed job —
 * rather than to treat the row as fresh and overwrite whatever is there.
 */
const cellSchema = z.union([textUpTo(EXTRACTED_TEXT_MAX), z.boolean()]);

/**
 * The longest name a rung has: one word.
 */
const RUNG_MAX = 64;

/**
 * Built when a ledger is read, from `COLUMNS`: `written` holds a cell for
 * each column this module writes, and a key for any other is dropped
 * unread, so a ledger an earlier deploy wrote still reads.
 */
function ledgerSchema() {
  const cells = Object.fromEntries(
    COLUMNS.map((column) => [column.field, cellSchema.optional()]),
  );
  return z.object({
    rung: textUpTo(RUNG_MAX),
    found: extractedProductSchema,
    written: z.object(cells),
    // Absent on a ledger written before #2247, while no page has given a
    // value, or for an address too long.
    page: textUpTo(MAX_PRODUCT_LINK_LENGTH).optional(),
  });
}
type Ledger = z.infer<ReturnType<typeof ledgerSchema>>;
type Cell = string | boolean;

/**
 * A garment category out of the ladder's free-text hint, or nothing.
 *
 * The column is documented as a category enum value and the closet reads
 * it as one, while the ladder emits whatever the shop wrote — "men's
 * pants/jogger", "Accessory". Only an exact member of the enum is written;
 * the rest stays in `found` for a mapper that does not exist yet.
 */
// A `Set<string>` rather than `.includes` on the tuple: the tuple's
// `includes` wants one of its own literals, and a hint is any string.
const CATEGORIES = new Set<string>(garmentCategories);

function asCategory(hint: string | undefined): string | undefined {
  if (hint === undefined) return undefined;
  const lowered = hint.trim().toLowerCase();
  return CATEGORIES.has(lowered) ? lowered : undefined;
}

/**
 * One typed column the ladder can fill: how to read it off the row, and how
 * to find it in the ladder's output. `find` hands back the comparable cell
 * *and* the write, together, so the write is only ever built from a value
 * that exists — there is no "apply the composition" that has to ask again
 * whether there was one. For the composition the cell is `verbatim` and the
 * write covers both columns, because they move together or not at all.
 */
interface Found {
  cell: Cell;
  write: (patch: Patch) => void;
}
type ColumnField = keyof ProductRow & keyof typeof products;
interface Column {
  field: ColumnField;
  current: (row: ProductRow) => Cell | null;
  find: (extracted: ExtractedProduct) => Found | undefined;
}

/**
 * A column whose cell is the value itself. `T` is inferred from `pick`, so
 * `write` is typed to its own column with no cast. `sameNamed` below is
 * this for a finding written as found; the category hint uses it directly,
 * because its finding is mapped on the way in.
 */
function plain<T extends Cell>(
  field: ColumnField,
  current: (row: ProductRow) => T | null,
  pick: (extracted: ExtractedProduct) => T | undefined,
  write: (patch: Patch, value: T) => void,
): Column {
  return {
    field,
    current,
    find: (extracted) => {
      const value = pick(extracted);
      if (value === undefined) return;
      return {
        cell: value,
        write: (patch) => {
          write(patch, value);
        },
      };
    },
  };
}

/**
 * The fields whose finding fits its column as found: same name on both
 * sides, and a value the column takes. Weight, fabric, layer, type and
 * the two flags are this; the composition and the category hint are not,
 * since each is turned into something else on the way in.
 */
type SameNamed = {
  [K in keyof ExtractedProduct & keyof ProductRow]-?: NonNullable<
    ExtractedProduct[K]
  > extends NonNullable<ProductRow[K]> & Cell
    ? K
    : never;
}[keyof ExtractedProduct & keyof ProductRow];

/**
 * A column written with its finding unchanged. `SameNamed` is what makes
 * the write sound: only a key whose finding is a value of its column can
 * be named here, so the patch takes the value as it is.
 */
function sameNamed(field: SameNamed): Column {
  return plain(
    field,
    (row) => row[field],
    (extracted) => extracted[field],
    (patch, value) => {
      Object.assign(patch, { [field]: value });
    },
  );
}

const COLUMNS: readonly Column[] = [
  {
    field: "fabricComposition",
    current: (row) => row.fabricComposition,
    find: (extracted) => {
      const composition = extracted.fabricComposition;
      if (composition === undefined) return;
      return {
        cell: composition.verbatim,
        write: (patch) => {
          patch.fabricComposition = composition.verbatim;
          patch.fabricParts = JSON.stringify(composition.parts ?? []);
        },
      };
    },
  },
  sameNamed("weight"),
  sameNamed("fabric"),
  sameNamed("windResistant"),
  sameNamed("waterResistant"),
  plain(
    "categoryHint",
    (row) => row.categoryHint,
    (extracted) => asCategory(extracted.categoryHint),
    (patch, category) => {
      patch.categoryHint = category;
    },
  ),
  // Design 318: what the page says the product is and how it is worn.
  sameNamed("type"),
  sameNamed("layer"),
];

export interface ApplyReport {
  filled: string[];
  refreshed: string[];
  kept: string[];
}

/**
 * The case table above, one row of it — answered as the report bucket the
 * column lands in, so the answer is observable rather than an intermediate
 * word that two buckets could share.
 */
function verdictFor(
  current: Cell | null,
  written: Cell | undefined,
  incoming: Cell,
): keyof ApplyReport | undefined {
  if (current === null) return written === undefined ? "filled" : "kept";
  if (current !== written) return "kept";
  return incoming === current ? undefined : "refreshed";
}

/**
Thrown when the row changed under us; the job is safe to run again.
*/
export class ExtractionConflictError extends Error {
  constructor(productId: string) {
    super(`Product ${productId} changed while extraction was being applied`);
    this.name = "ExtractionConflictError";
  }
}

/**
 * What enrichment last wrote to each column — the only part of the ledger
 * the read side needs. A row with no ledger has had nothing written to it.
 */
function lastWritten(row: ProductRow): Ledger["written"] {
  if (row.extracted === null) return {};
  // Both parses throw on purpose — see `ledgerSchema`.
  const stored: unknown = JSON.parse(row.extracted);
  return ledgerSchema().parse(stored).written;
}

/**
 * Whether enrichment has written any column of this product: "specs from
 * the page" rather than "read the page and found nothing" (design 163,
 * round 43 #94).
 *
 * The read side's question, so unlike `lastWritten` it never throws: a
 * ledger it cannot read answers "nothing written" rather than taking
 * garment detail down over someone else's product. `String(null)` is
 * "null", which parses to a value the schema refuses, so a product with no
 * ledger takes the same path as one with a bad ledger.
 */
export function hasWrittenSpecs(extracted: string | null): boolean {
  return Object.keys(readLedger(extracted).written ?? {}).length > 0;
}

/**
What a ledger says, or nothing of one that cannot be read.
*/
function readLedger(extracted: string | null): Partial<Ledger> {
  try {
    return ledgerSchema().safeParse(JSON.parse(String(extracted))).data ?? {};
  } catch {
    return {};
  }
}

/**
 * The page the product's facts last came from, as its ledger says it
 * (#2247): the latest that gave a value a column now holds. A page read
 * since that was set aside, or that agreed and gave none of them, is never
 * named. Reads as `hasWrittenSpecs` does, and never throws.
 */
export function ledgerPage(extracted: string | null): string | undefined {
  return readLedger(extracted).page;
}

export async function applyExtraction(
  db: PrimaryCoreDb,
  productId: string,
  answer: ExtractedProduct,
  rung: Rung,
  page: string,
): Promise<ApplyReport> {
  // Whoever calls, only fields that pass their own schema are written to a
  // column or kept in the ledger, so the ledger always reads back (SA-L17).
  const extracted = validExtracted(answer);
  const [row] = await db
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (row === undefined) throw new Error(`Product ${productId} not found`);

  const previous = lastWritten(row);
  const written: Ledger["written"] = { ...previous };
  const patch: Patch = {};
  const report: ApplyReport = { filled: [], refreshed: [], kept: [] };
  let source = ledgerPage(row.extracted);

  // The row as it was read: the ledger, and every column about to change.
  const asRead: SQL[] = [
    row.extracted === null
      ? isNull(products.extracted)
      : eq(products.extracted, row.extracted),
  ];

  for (const column of COLUMNS) {
    const current = column.current(row);
    const found = column.find(extracted);
    if (found === undefined) continue;
    if (found.cell === current) source = page;
    const verdict = verdictFor(current, previous[column.field], found.cell);
    if (verdict === undefined) continue;
    report[verdict].push(column.field);
    if (verdict === "kept") continue;
    found.write(patch);
    source = page;
    asRead.push(
      current === null
        ? isNull(products[column.field])
        : eq(products[column.field], current),
    );
    written[column.field] = found.cell;
  }

  const next: Ledger = {
    rung,
    found: extracted,
    written,
    page: textUpTo(MAX_PRODUCT_LINK_LENGTH).safeParse(source).data,
  };
  const updated = await db
    .update(products)
    .set({
      ...patch,
      extracted: JSON.stringify(next),
      extractionStatus: "done",
    })
    .where(and(eq(products.id, productId), ...asRead))
    .returning({ id: products.id });
  if (updated.length === 0) throw new ExtractionConflictError(productId);

  return report;
}
