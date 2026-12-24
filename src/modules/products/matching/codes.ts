import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { productCodes, products } from "../../../db/schema-core";

type ProductRow = typeof products.$inferSelect;
import { chunked, readInChunks } from "../../../lib/chunked";
import type { ProductCode } from "../../../lib/contracts";
import {
  PRODUCT_CODE_KINDS,
  type ProductCodeSource,
} from "../../../lib/contracts/product-links";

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
 * The product a trusted code of the brand is already mapped to, if any,
 * among the products `which` allows: an active one for rule 1, or the one
 * product a page is checked against (`pageAgreement`). One read a kind,
 * each list chunked under D1's cap.
 */
export async function productOfCodes(
  db: PrimaryCoreDb,
  brandId: string,
  codes: readonly ProductCode[],
  which: SQL,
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
            which,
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
 * product, with one exception: a code from the brand's own page
 * (`brand`) replaces a mapping from another page (`other`), and a mapping
 * from another page never replaces the brand's. Between two pages of one
 * source the first match stands, and a disagreement is for a merge to
 * settle, not the last page read.
 */
export async function mapCodes(
  db: PrimaryCoreDb,
  brandId: string,
  productId: string,
  codes: readonly ProductCode[],
  source: ProductCodeSource,
): Promise<void> {
  // A code is five bound values and a brand's upsert binds two more, so
  // nineteen a statement (97) is the most D1's cap of 100 allows (#2240).
  for (const chunk of chunked(codes, 19)) {
    const insert = db
      .insert(productCodes)
      .values(chunk.map((code) => ({ brandId, productId, source, ...code })));
    await (source === "brand"
      ? insert.onConflictDoUpdate({
          target: [productCodes.brandId, productCodes.kind, productCodes.code],
          set: { productId: sql`excluded.product_id`, source },
          setWhere: eq(productCodes.source, "other"),
        })
      : insert.onConflictDoNothing());
  }
}
