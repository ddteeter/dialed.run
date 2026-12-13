import {
  and,
  asc,
  eq,
  exists,
  isNull,
  lte,
  ne,
  not,
  notExists,
  sql,
} from "drizzle-orm";

import {
  cronCheckpoints,
  productMatchDecisions,
  products,
} from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import { genderOfName } from "../../../lib/contracts/product-genders";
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
 * A product whose new identity another product already holds (a "Men's
 * Rover Tee" beside a "Rover Tee", both now `men`) is left as it is. A
 * `gender_held` decision on the backfill's path records it once, and a
 * later run passes over it: merging the two is #392's.
 *
 * Re-runnable (law 1): it reads only products with no gender made before
 * the cutoff and not yet logged, and each write's condition is in its own
 * SQL. Runs from the daily upkeep until it finds nothing left.
 */
export async function backfillProductGenders(
  db: PrimaryCoreDb,
  pageSize = 50,
): Promise<void> {
  const cutoff = await genderCutoff(db);
  let page: readonly Unfilled[];
  // Each page's batch fills or logs every product it read, so the next
  // read starts past them, and a page short of full is the last.
  do {
    page = await unfilledPage(db, cutoff, pageSize);
    const [first, ...rest] = page.flatMap((product) =>
      fillStatements(db, product),
    );
    if (first !== undefined) await db.batch([first, ...rest]);
  } while (page.length === pageSize);
}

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
  cutoff: number,
  pageSize: number,
): Promise<Unfilled[]> {
  const unfilled = and(
    isNull(products.gender),
    lte(products.createdAt, cutoff),
    notExists(leftBefore(db)),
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
The log of a product an earlier run left: the outer product's.
*/
function leftBefore(db: PrimaryCoreDb) {
  const id = sql`${heldPrefix()} || ${products.id}`;
  return db
    .select({ one: sql`1` })
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.id, id));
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
function fillStatements(db: PrimaryCoreDb, product: Unfilled) {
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
  ];
}
