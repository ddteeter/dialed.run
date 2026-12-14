import { and, eq, exists, isNull, ne, not, sql, type SQL } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { productMatchDecisions, products } from "../../../db/schema-core";
import { domainOf } from "../../../lib/domain";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { rowWhere } from "../../../lib/sql/row-where";
import { brandDomainsOf, isBrandDomain } from "../links";
import { productWithBrand } from "./agree";
import { cleanName, identityName, isListedProductName } from "./names";

/**
 * A product takes the name its brand's own page gives it (design 364 §3):
 * a retailer's title that made the product is replaced by the brand's
 * name, field by field as the ledger replaces the retailer's facts. Only
 * from a page on the brand's list, and only a name: `renamed`, `same`
 * when it already is, `taken` when another product of the brand has it
 * (logged for merging, #392), `kept` when a person corrected the name on
 * the Desk, whose word stands, `listed` when the name holds a listed
 * phrase, as a save's would (`isListedProductName`), and `notBrand` for
 * any other page.
 *
 * **Every rename is logged** (owner, 2026-12-11): a `renamed` decision
 * with the old name and the new, in the batch that renames.
 */
export async function takeBrandName(
  db: PrimaryCoreDb,
  productId: string,
  pageUrl: string,
  pageName: string | undefined,
): Promise<"renamed" | "same" | "taken" | "kept" | "listed" | "notBrand"> {
  const product = await productWithBrand(db, productId);
  const domain = domainOf(pageUrl);
  if (product === undefined || pageName === undefined || domain === undefined)
    return "notBrand";
  const domains = await brandDomainsOf(db, product.brandId);
  if (!isBrandDomain(domain, domains)) return "notBrand";
  if (isListedProductName(product.brandName, pageName)) return "listed";
  const name = cleanName(pageName, product.brandName);
  // Without its gender word (design 369 §1): the gender is the product's,
  // which a page never changes.
  const identity = identityName(name);
  if (identity === "" || identity === product.normalizedName) return "same";
  const freeToName = and(
    eq(products.id, productId),
    not(nameTakenBy(db, product.brandId, identity)),
    // A name a person corrected on the Desk (R48·130), which a page does
    // not undo: the lock is on the product, which outlives the correction.
    isNull(products.nameCorrectedAt),
  );
  const [, renamed] = await db.batch([
    renameLog(db, freeToName, {
      id: newUlid(),
      createdAt: nowSeconds(),
      brandId: product.brandId,
      path: "read",
      facts: JSON.stringify({ oldName: product.name, newName: name }),
      candidates: "[]",
      rule: "renamed",
      productId,
    }),
    // batch-unguarded -- a rename that misses is a taken or a corrected name, which logIfTaken reports after
    db
      .update(products)
      .set({ name, normalizedName: identity })
      .where(freeToName)
      .returning({ id: products.id }),
  ]);
  return renamed.length === 0
    ? logIfTaken(db, product.brandId, productId, identity, name)
    : "renamed";
}

/**
 * The `renamed` decision, written only while the product is free to take
 * the name, so it is logged exactly when the rename in its batch lands.
 */
function renameLog(
  db: PrimaryCoreDb,
  freeToName: SQL | undefined,
  row: typeof productMatchDecisions.$inferInsert,
) {
  const free = db
    .select({ one: sql`1` })
    .from(products)
    .where(freeToName);
  // batch-unguarded -- held to the rename's own condition: a rename that misses logs nothing
  return db
    .insert(productMatchDecisions)
    .select(rowWhere(productMatchDecisions, row, exists(free)));
}

/**
 * Another product of the brand already named so, of any gender: while
 * `products_brand_name` stands (design 369 §6), it refuses a second cut
 * of a name as it refuses a second product.
 */
function nameTakenBy(db: PrimaryCoreDb, brandId: string, identity: string) {
  // Not this product: its own name is not `identity`, or nothing changes.
  // The subquery reads only its own rows and the bound values, so its
  // `products` is the inner one: SQL names resolve innermost first.
  const named = and(
    eq(products.brandId, brandId),
    eq(products.normalizedName, identity),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(products)
      .where(named),
  );
}

/**
 * Why the rename wrote nothing: the brand's name is another product's,
 * logged with both, or a person's correction stands.
 */
async function logIfTaken(
  db: PrimaryCoreDb,
  brandId: string,
  productId: string,
  identity: string,
  name: string,
): Promise<"taken" | "kept"> {
  // fallow-ignore-next-line code-duplication -- a drizzle read of a product and its brand's names; it rhymes with feed and safety reads only in query shape
  const [holder] = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.brandId, brandId),
        eq(products.normalizedName, identity),
        ne(products.id, productId),
      ),
    )
    .limit(1);
  if (holder === undefined) return "kept";
  await db.insert(productMatchDecisions).values({
    id: newUlid(),
    createdAt: nowSeconds(),
    brandId,
    path: "read",
    facts: JSON.stringify({ name }),
    candidates: JSON.stringify([{ id: holder.id, name }]),
    rule: "name_taken",
    productId,
  });
  return "taken";
}
