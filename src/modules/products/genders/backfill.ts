import {
  and,
  asc,
  eq,
  exists,
  gt,
  isNull,
  lte,
  ne,
  not,
  sql,
} from "drizzle-orm";

import {
  cronCheckpoints,
  productMatchDecisions,
  products,
} from "../../../db/schema-core";
import type { BatchItem } from "drizzle-orm/batch";

import type { PrimaryCoreDb } from "../../../env";
import {
  genderOfName,
  type ProductGender,
} from "../../../lib/contracts/product-genders";
import { nowSeconds } from "../../../lib/now";
import { normalizeIdentity } from "../../../lib/normalize";
import { rowWhere } from "../../../lib/sql/row-where";

/**
 * The checkpoint row the expand migration wrote (design 369 §5): the time
 * the gender column arrived. A product made before it has no gender because
 * nothing could give it one; a product made after it with none was saved
 * with none, and the backfill leaves it alone.
 */
export const GENDER_BACKFILL = "product-gender-backfill";

/**
 * Products that existed before the gender column, given one (design 369
 * §5, owner's call 3). A name with a gender word gets that gender, and its
 * normalized name without the word. Every other product gets `men`, since
 * every product made before the column is a men's cut (owner, 2026-12-13).
 *
 * A product whose new name another product of the brand already holds is
 * left as it is: a "Men's Rover Tee" beside a "Rover Tee", both now `men`,
 * whose merge is #392's, and a "Women's Rover Tee" beside it, which the
 * old identity index refuses until the contract step drops it. A
 * `gender_held` decision on the backfill's path records it once, and each
 * later firing tries it again, so the second fills once that index is gone.
 *
 * `alongside` gives the statements that go in the same batch as each
 * product's fill: the closet's fill of that product's garments, so a
 * garment takes its product's gender once, when the product gets it, and
 * never again (a product filled is never read again).
 *
 * Bounded: at most `pages` pages of `pageSize` a firing, read in id order
 * past the last page's, so a left product never holds up the rest. What
 * is left over is the next day's.
 *
 * Re-runnable (law 1): it reads only products with no gender made before
 * the cutoff, and each write's condition is in its own SQL. Runs from the
 * daily upkeep until it finds nothing left.
 */
export async function backfillProductGenders(
  db: PrimaryCoreDb,
  alongside: FilledWith,
  { pageSize, pages }: Bound = FIRING_BOUND,
): Promise<void> {
  const cutoff = await genderCutoff(db);
  let after = "";
  for (let read = 0; read < pages; read += 1) {
    const [head, ...tail] = await unfilledPage(db, {
      cutoff,
      after,
      pageSize,
    });
    if (head === undefined) return;
    await db.batch([
      ...fillStatements(db, head, alongside),
      ...tail.flatMap((product) => fillStatements(db, product, alongside)),
    ]);
    after = (tail.at(-1) ?? head).id;
  }
}

interface Bound {
  readonly pageSize: number;
  readonly pages: number;
}

/**
 * A firing's share: two pages of 50, three statements a product (its
 * fill, its log, its garments'), so about 300 of the daily upkeep's
 * statements, beside the other jobs in that invocation.
 */
export const FIRING_BOUND: Bound = { pageSize: 50, pages: 2 };

/**
 * When the gender column arrived (`GENDER_BACKFILL`). Where the expand
 * migration's row is missing, 0: no row was made before it, so there is
 * nothing to fill. The closet's garments are filled to the same time.
 */
export async function genderCutoff(db: PrimaryCoreDb): Promise<number> {
  const [cutoff] = await db
    .select({ at: cronCheckpoints.lastRunAt })
    .from(cronCheckpoints)
    .where(eq(cronCheckpoints.cronName, GENDER_BACKFILL));
  return cutoff?.at ?? 0;
}

/**
 * What else a product's fill carries in its batch, given the product and
 * the gender it is filled with. Each statement is held to the fill having
 * landed, since the batch runs it either way.
 */
export type FilledWith = (
  productId: string,
  gender: ProductGender,
) => readonly BatchItem<"sqlite">[];

interface Unfilled {
  readonly id: string;
  readonly brandId: string;
  readonly name: string;
  readonly normalizedName: string;
}

/**
A page of the products still to fill, in id order.
*/
async function unfilledPage(
  db: PrimaryCoreDb,
  {
    cutoff,
    after,
    pageSize,
  }: { cutoff: number; after: string; pageSize: number },
): Promise<Unfilled[]> {
  const unfilled = and(
    isNull(products.gender),
    lte(products.createdAt, cutoff),
    gt(products.id, after),
  );
  return db
    .select({
      id: products.id,
      brandId: products.brandId,
      name: products.name,
      normalizedName: products.normalizedName,
    })
    .from(products)
    .where(unfilled)
    .orderBy(asc(products.id))
    .limit(pageSize);
}

/**
The id prefix of a product the backfill left.
*/
function heldPrefix(): string {
  return "gender-backfill:";
}

/**
Another product of the brand that holds the identity `normalizedName`.
*/
function heldBy(db: PrimaryCoreDb, product: Unfilled, normalizedName: string) {
  const other = and(
    eq(products.brandId, product.brandId),
    eq(products.normalizedName, normalizedName),
    ne(products.id, product.id),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(products)
      .where(other),
  );
}

/**
 * One product's fill: its gender and identity, unless another product
 * holds that identity, in which case the log says so instead. Both read
 * the same condition when they run, so exactly one lands.
 */
function fillStatements(
  db: PrimaryCoreDb,
  product: Unfilled,
  alongside: FilledWith,
) {
  const named = genderOfName(product.name);
  const gender = named.gender ?? "men";
  const normalizedName =
    named.gender === undefined
      ? product.normalizedName
      : normalizeIdentity(named.name);
  const taken = heldBy(db, product, normalizedName);
  const left = rowWhere(
    productMatchDecisions,
    {
      id: `${heldPrefix()}${product.id}`,
      createdAt: nowSeconds(),
      brandId: product.brandId,
      path: "backfill",
      facts: JSON.stringify({ name: product.name, gender }),
      candidates: "[]",
      rule: "gender_held",
      productId: product.id,
    },
    taken,
  );
  return [
    // batch-unguarded -- a product whose new identity another holds is left as it is, and the log beside it records that
    db
      .update(products)
      .set({ gender, normalizedName })
      .where(and(eq(products.id, product.id), not(taken))),
    // batch-unguarded -- logged only when the identity is held, which is when the update beside it changed nothing
    db.insert(productMatchDecisions).select(left).onConflictDoNothing(),
    ...alongside(product.id, gender),
  ] as const;
}
