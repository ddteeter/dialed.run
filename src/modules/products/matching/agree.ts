import { eq } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { brands, products } from "../../../db/schema-core";
import type { ProductCode } from "../../../lib/contracts";
import type { ProductCodeSource } from "../../../lib/contracts/product-links";
import { domainOf } from "../../../lib/domain";
import { brandDomainsOf, isBrandDomain, type ProductRef } from "../links";
import { mapCodes, productOfCodes, trustedCodes } from "./codes";
import { cleanName } from "./names";
import { isNear } from "./score";

/**
 * A product with its brand's name, as a page is weighed against it.
 * Undefined for a product that is not there.
 */
export async function productWithBrand(db: PrimaryCoreDb, productId: string) {
  const [product] = await db
    .select({
      brandId: products.brandId,
      // fallow-ignore-next-line code-duplication -- a drizzle read of a product and its brand's names; it rhymes with feed and safety reads only in query shape
      brandName: brands.name,
      name: products.name,
      normalizedName: products.normalizedName,
    })
    .from(products)
    .innerJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.id, productId));
  return product;
}

/**
 * What a read page says it is, for `pageAgreement`: where it landed
 * (undefined when that is not known, which is no brand's page), the name
 * it gives and the codes it carries.
 */
export type PageFacts = Readonly<{
  landed: string | undefined;
  name: string | undefined;
  codes: readonly ProductCode[];
}>;

/**
 * Whether a page agrees with a product, and what its codes may do there.
 *
 * - `agrees`: a page is applied to a product only when it agrees with it
 *   (owner, 2026-12-11): a trusted code on the page is already mapped to
 *   the product, or the page's cleaned name is near the product's name.
 * - `isNear`: the names agree, by rule 3's nearness (`isNear`).
 * - `codes`: the page's trusted codes, and `source` where they come from.
 */
export type PageCheck = Readonly<{
  product: ProductRef;
  agrees: boolean;
  isNear: boolean;
  codes: readonly ProductCode[];
  source: ProductCodeSource;
}>;

/**
 * A page weighed against the product it would be applied to (owner,
 * 2026-12-11): the one check before any of a read is applied, in the
 * enrichment consumer and on a save of a pasted link. Nearness is rule
 * 3's (`isNear`), between the page's cleaned name (`cleanName`) and the
 * product's name.
 */
export async function pageAgreement(
  db: PrimaryCoreDb,
  productId: string,
  page: PageFacts,
): Promise<PageCheck> {
  const product = await productWithBrand(db, productId);
  const brandId = String(product?.brandId);
  const domain = domainOf(page.landed);
  const isBrandPage =
    domain !== undefined &&
    isBrandDomain(domain, await brandDomainsOf(db, brandId));
  const codes = trustedCodes(page.codes, isBrandPage);
  // A page with no name, or a product that is not there, agrees by no name.
  const isNamesAgree =
    page.name !== undefined &&
    product !== undefined &&
    isNear(cleanName(page.name, product.brandName), product.name);
  const isAgrees =
    isNamesAgree ||
    (await productOfCodes(db, brandId, codes, eq(products.id, productId))) !==
      undefined;
  return {
    product: { id: productId, brandId },
    agrees: isAgrees,
    isNear: isNamesAgree,
    codes,
    source: isBrandPage ? "brand" : "other",
  };
}

/**
 * A checked page's trusted codes, mapped to its product (rule 1), from
 * the source the page is.
 */
export async function mapPageCodes(
  db: PrimaryCoreDb,
  check: PageCheck,
): Promise<void> {
  const { product } = check;
  await mapCodes(db, product.brandId, product.id, check.codes, check.source);
}
