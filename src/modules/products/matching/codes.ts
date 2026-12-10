import { and, eq, inArray } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { productCodes, products } from "../../../db/schema-core";

type ProductRow = typeof products.$inferSelect;
import { chunked, readInChunks } from "../../../lib/chunked";
import type { ProductCode } from "../../../lib/contracts";
import { PRODUCT_CODE_KINDS } from "../../../lib/contracts/product-links";

/**
 * The codes a match may rest on (design 364 §4): a GTIN from any page,
 * since its check digit holds and one number is one size and colour of
 * one product everywhere; a style number only from the brand's own page,
 * because a retailer's SKU is its own number.
 */
export function trustedCodes(
  codes: readonly ProductCode[],
  isBrandPage: boolean,
): ProductCode[] {
  return codes.filter((code) => isBrandPage || code.kind === "gtin");
}

/**
 * The product a trusted code of the brand is already mapped to (rule 1),
 * if any. One read a kind, each list chunked under D1's cap.
 */
export async function productOfCodes(
  db: PrimaryCoreDb,
  brandId: string,
  codes: readonly ProductCode[],
): Promise<ProductRow | undefined> {
  for (const kind of PRODUCT_CODE_KINDS) {
    const ofKind = codes
      .filter((code) => code.kind === kind)
      .map((code) => code.code);
    const [found] = await readInChunks(ofKind, (chunk) =>
      db
        // fallow-ignore-next-line code-duplication -- the drizzle join-and-filter idiom; it rhymes with band-signals.ts bandSignalsForEntry only in shape, over unrelated tables
        .select({ product: products })
        .from(productCodes)
        .innerJoin(products, eq(products.id, productCodes.productId))
        .where(
          and(
            eq(productCodes.brandId, brandId),
            eq(productCodes.kind, kind),
            inArray(productCodes.code, chunk),
          ),
        )
        .limit(1),
    );
    if (found !== undefined) return found.product;
  }
  return undefined;
}

/**
 * Map trusted codes up to the product they were read for, so the next
 * page carrying one finds it (rule 1). A code already mapped keeps its
 * product: the first match stands, and a disagreement is for a merge to
 * settle, not the last page read.
 */
export async function mapCodes(
  db: PrimaryCoreDb,
  brandId: string,
  productId: string,
  codes: readonly ProductCode[],
): Promise<void> {
  // A code is four bound values; twenty a statement keeps under D1's cap.
  for (const chunk of chunked(codes, 20)) {
    await db
      .insert(productCodes)
      .values(chunk.map((code) => ({ brandId, productId, ...code })))
      .onConflictDoNothing();
  }
}
