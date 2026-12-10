import { and, eq, exists, ne, not, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type { PrimaryCoreDb } from "../../../env";
import {
  brands,
  productCorrections,
  productMatchDecisions,
  products,
} from "../../../db/schema-core";
import { domainOf } from "../../../lib/domain";
import { newUlid } from "../../../lib/ids";
import { normalizeIdentity } from "../../../lib/normalize";
import { nowSeconds } from "../../../lib/now";
import { qualified } from "../../../lib/sql/qualified";
import { brandDomainsOf, isBrandDomain } from "../links";
import { cleanName } from "./names";

const other = alias(products, "other");

/**
 * A product takes the name its brand's own page gives it (design 364 §3):
 * a retailer's title that made the product is replaced by the brand's
 * name, field by field as the ledger replaces the retailer's facts. Only
 * from a page on the brand's list, and only a name: `renamed`, `same`
 * when it already is, `taken` when another product of the brand has it
 * (logged for merging, #392), `kept` when a person corrected the name on
 * the Desk, whose word stands, and `notBrand` for any other page.
 */
export async function takeBrandName(
  db: PrimaryCoreDb,
  productId: string,
  pageUrl: string,
  pageName: string | undefined,
): Promise<"renamed" | "same" | "taken" | "kept" | "notBrand"> {
  // fallow-ignore-next-line code-duplication -- a drizzle read of a product and its brand's names; it rhymes with feed and safety reads only in query shape
  const [product] = await db
    .select({
      brandId: products.brandId,
      brandName: brands.name,
      normalizedName: products.normalizedName,
    })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.id, productId));
  const domain = domainOf(pageUrl);
  if (product === undefined || pageName === undefined || domain === undefined)
    return "notBrand";
  const domains = await brandDomainsOf(db, product.brandId);
  if (!isBrandDomain(domain, domains)) return "notBrand";
  const name = cleanName(pageName, product.brandName);
  const identity = normalizeIdentity(name);
  if (identity === "" || identity === product.normalizedName) return "same";
  const freeToName = and(
    eq(products.id, productId),
    not(nameTakenBy(db, product.brandId, identity)),
    not(nameCorrected(db)),
  );
  const [renamed] = await db
    .update(products)
    .set({ name, normalizedName: identity })
    .where(freeToName)
    .returning({ id: products.id });
  return renamed === undefined
    ? logIfTaken(db, product.brandId, productId, identity, name)
    : "renamed";
}

/**
Another product of the brand already named so.
*/
function nameTakenBy(db: PrimaryCoreDb, brandId: string, identity: string) {
  // Not this product: its own name is not `identity`, or nothing changes.
  const named = and(
    eq(other.brandId, brandId),
    eq(other.normalizedName, identity),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(other)
      .where(named),
  );
}

/**
A name a person corrected on the Desk (R48·130), which a page does not undo.
*/
function nameCorrected(db: PrimaryCoreDb) {
  const thisProduct = qualified(products, products.id);
  const corrected = and(
    eq(productCorrections.productId, thisProduct),
    eq(productCorrections.field, "name"),
    eq(productCorrections.status, "applied"),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(productCorrections)
      .where(corrected),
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
