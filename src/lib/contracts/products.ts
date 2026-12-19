/**
 * Products — one section of the shared contracts, re-exported whole by
 * `../contracts.ts`. Import from there, not from here.
 */
import { z } from "zod";

import { listUpTo, textUpTo } from "../sized";
import {
  httpsUrlSchema,
  MAX_PRODUCT_LINK_LENGTH,
  productLinkSchema,
} from "./common";
import { allGarmentTypes } from "./garment-fields";
import { layeredAttributes } from "./garments";
import { PRODUCT_GENDERS } from "./product-genders";
import { LINK_AVAILABILITIES, PRODUCT_CODE_KINDS } from "./product-links";

// ---- Products (D-26/D-31/D-34) --------------------------------------------

/**
 * Field-level, because two schemas need the same rule under different keys:
 * `productDraftSchema` below takes `brand`/`name`, and the server function
 * that resolves brand and product together takes `brandName`/`productName`
 * to match its service signature. Written out twice, a change to the brand
 * length would land in one and not the other, and the product name cap is
 * not the garment name cap (80) — so the numbers cannot be shared any
 * further up either.
 */
export const brandNameSchema = z.string().min(1).max(60);
export const productNameSchema = z.string().min(1).max(120);

export const productDraftSchema = z.object({
  brand: brandNameSchema,
  name: productNameSchema,
  sourceUrl: productLinkSchema.optional(),
});
export type ProductDraft = z.infer<typeof productDraftSchema>;

/**
 * The longest text an extraction holds in any field, and the most entries
 * in any of its lists: well past what any field is stored at (a
 * composition's 500 characters, `COMPOSITION_LIMITS` below), so a row an
 * earlier deploy wrote reads back, while a page's read still states a
 * size.
 */
export const EXTRACTED_TEXT_MAX = 8192;
export const EXTRACTED_LIST_MAX = 100;

/**
Multi-part by design (D-34): `verbatim` is kept exactly as published.
*/
const fabricMaterialSchema = z.object({
  material: textUpTo(EXTRACTED_TEXT_MAX),
  pct: z.number().min(0).max(100).optional(),
});
export const fabricPartSchema = z.object({
  part: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  materials: listUpTo(fabricMaterialSchema, EXTRACTED_LIST_MAX).min(1),
});
export const fabricCompositionSchema = z.object({
  verbatim: textUpTo(EXTRACTED_TEXT_MAX),
  parts: listUpTo(fabricPartSchema, EXTRACTED_LIST_MAX).optional(),
});
export type FabricComposition = z.infer<typeof fabricCompositionSchema>;

/**
 * What `products.fabric_parts` holds, on the way back out.
 *
 * The column is `text`, so a read is a trust boundary like any other even
 * though the write was ours: a row written by an older deploy, or by hand
 * against the local D1, is `unknown` until this says otherwise.
 * `JSON.parse(x) as FabricPart[]` is the violation CLAUDE.md names.
 */
export const fabricPartsSchema = listUpTo(fabricPartSchema, EXTRACTED_LIST_MAX);
export type FabricPart = z.infer<typeof fabricPartSchema>;

/**
 * One product code a page carries (design 364 §4): a GTIN, already checked
 * and written as 14 digits, or a style number as the page wrote it, in
 * upper case. Held to a length no real code comes near.
 */
export const productCodeSchema = z.object({
  kind: z.enum(PRODUCT_CODE_KINDS),
  code: z.string().min(1).max(64),
});
export type ProductCode = z.infer<typeof productCodeSchema>;

/**
 * The most codes one page's read keeps: a product with every size in
 * every colour can list hundreds of GTINs, and any one of them finds it.
 */
export const MAX_PRODUCT_CODES = 100;

/**
 * What the extraction ladder emits; every field independently optional.
 *
 * The attributes are a garment's own (`layeredAttributes`), and `type`
 * (design 318) is any category's: whether it suits a garment's category
 * is asked where the garment borrows it.
 */
export const extractedProductSchema = z.object({
  name: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  brand: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  categoryHint: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  type: z.enum(allGarmentTypes).optional(),
  fabricComposition: fabricCompositionSchema.optional(),
  ...layeredAttributes,
  imageUrl: httpsUrlSchema.optional(),
  /**
   * The page's product codes (design 364 §4), every variant's mapped up to
   * the product. Matching reads them; no column holds them.
   */
  codes: z.array(productCodeSchema).max(MAX_PRODUCT_CODES).optional(),
  /**
   * What the page's offers said at this read: `linkRoles`' "in stock".
   */
  availability: z.enum(LINK_AVAILABILITIES).optional(),
  /**
   * The gender the page's data names (design 369 §2): JSON-LD's audience,
   * Shopify's tags or product type. Matching weighs it with the name's
   * words and the address; it is never written to a product.
   */
  gender: z.enum(PRODUCT_GENDERS).optional(),
});
export type ExtractedProduct = z.infer<typeof extractedProductSchema>;

/**
 * How much of a fabric composition is kept (owner, 2026-11-21): about three
 * times the longest the eval corpus holds, 160 characters in a few parts.
 */
export const COMPOSITION_LIMITS = {
  verbatim: 500,
  parts: 10,
  materials: 10,
  name: 60,
} as const;

/**
The composition schemas above, each string and list held to its limit.
Built on call, with the stored fields below, so their bounds are not
static mutants (design 283).
*/
function storedCompositionSchema() {
  const storedMaterialSchema = fabricMaterialSchema.extend({
    material: fabricMaterialSchema.shape.material.max(COMPOSITION_LIMITS.name),
  });
  const storedPartSchema = fabricPartSchema.extend({
    part: fabricPartSchema.shape.part
      .unwrap()
      .max(COMPOSITION_LIMITS.name)
      .optional(),
    materials: z
      .array(storedMaterialSchema)
      .min(1)
      .max(COMPOSITION_LIMITS.materials),
  });
  return fabricCompositionSchema.extend({
    verbatim: fabricCompositionSchema.shape.verbatim.max(
      COMPOSITION_LIMITS.verbatim,
    ),
    parts: z.array(storedPartSchema).max(COMPOSITION_LIMITS.parts).optional(),
  });
}

/**
 * Each field as it may be stored: its own member of the schema above, and
 * a name and brand no longer than a product's own (SA-L17). A category
 * hint gets a brand's bound, being a word or two; an image's address is
 * no longer than a product link; a composition is held to
 * `COMPOSITION_LIMITS`.
 */
function storedFieldSchemas(): Readonly<Record<string, z.ZodType>> {
  return {
    ...extractedProductSchema.shape,
    name: productNameSchema,
    brand: brandNameSchema,
    categoryHint: brandNameSchema,
    imageUrl: z.string().max(MAX_PRODUCT_LINK_LENGTH).pipe(httpsUrlSchema),
    fabricComposition: storedCompositionSchema(),
  };
}

/**
 * What a page gave, keeping only the fields that pass their own schema
 * (SA-L17): a bad image costs the image, not the name beside it. Each
 * field is kept as its schema parsed it, so a key the schema does not
 * name, inside a composition or a part, is dropped. Every rung's answer
 * passes through here, and so does the ledger a product stores, so
 * nothing is stored that its reader would refuse.
 */
export function validExtracted(
  candidate: Readonly<Partial<Record<keyof ExtractedProduct, unknown>>>,
): ExtractedProduct {
  const valid: ExtractedProduct = {};
  for (const [key, schema] of Object.entries(storedFieldSchemas())) {
    const value: unknown = Reflect.get(candidate, key);
    if (value === undefined) continue;
    const parsed = schema.safeParse(value);
    if (parsed.success) Reflect.set(valid, key, parsed.data);
  }
  return valid;
}

/**
Deterministic rungs (JSON-LD, Shopify JSON, OG) implement this per source.
*/
export interface PageExtractor {
  readonly rung: "jsonld" | "shopify" | "og";
  /**
   * `undefined`, not `null`, for "this rung found nothing" — `unicorn/no-null`
   * is repo policy and `src/` contains no `return null`, so the original
   * signature could not be implemented without a suppression nobody may add.
   * Changed by 107 when the first rung was written; no other lane implements
   * or calls this.
   */
  extract(url: URL, html: string): ExtractedProduct | undefined;
}

/**
LLM rung behind an adapter; eval decides the implementation (D-32).
*/
export interface ExtractionModel {
  extract(pageText: string, hint: { url: string }): Promise<ExtractedProduct>;
}

/**
 * How long a piece waits on its link's read (Design 390.3, coordinator-24's
 * reading): two minutes from the claim, end to end. Inside it F shows
 * [READING] and the queue's retries and the sweep run as usual; past it the
 * read is a miss for whatever was waiting, and nothing it finds later is
 * applied to a piece saved while it ran. A contract rather than the read's
 * own, because F stops polling at it in the client bundle too.
 */
export const READ_DEADLINE_S = 120;
