import { z } from "zod";

import {
  allGarmentTypes,
  garmentCategoriesInOrder,
  garmentTypesFor,
  type GarmentCategory,
  type GarmentType,
} from "../../../lib/contracts/garment-fields";
import {
  EXTRACTED_TEXT_MAX,
  extractedProductSchema,
  layeredAttributes,
  type ExtractedProduct,
} from "../../../lib/contracts";
import { textUpTo } from "../../../lib/sized";
import { cleanName } from "../../products/matching";

/**
 * What a link fills on F (design 318, Design 390.2): the fields a page can
 * state about a piece. Size, colour and visibility are the runner's and
 * never fill; the composition is the product's, shown on its own.
 *
 * One shape for every source (a product row, a read's extraction) and
 * every reader (F, and the bulk paste's drafts), so the two screens cannot
 * fill differently.
 */
const linkFillSchema = z.object({
  name: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  brand: textUpTo(EXTRACTED_TEXT_MAX).optional(),
  category: z.enum(garmentCategoriesInOrder).optional(),
  type: z.enum(allGarmentTypes).optional(),
  ...layeredAttributes,
});
export type LinkFill = z.infer<typeof linkFillSchema>;

/**
 * The category a type belongs to: every type is one category's
 * (`test/garment-fields.test.ts` pins that), so a page that says "tee"
 * has said "top".
 */
function categoryOfType(
  type: GarmentType | undefined,
): GarmentCategory | undefined {
  return garmentCategoriesInOrder.find((category) => {
    const types: readonly (GarmentType | undefined)[] =
      garmentTypesFor(category);
    return types.includes(type);
  });
}

/**
 * The category and type together, held to each other: a stated category
 * wins, a type of another category is dropped, and a type alone names its
 * category.
 */
function categoryAndType(
  hint: string | null | undefined,
  type: string | null | undefined,
): Pick<LinkFill, "category" | "type"> {
  const stated = linkFillSchema.shape.category.safeParse(
    hint?.trim().toLowerCase(),
  ).data;
  const typed = linkFillSchema.shape.type.safeParse(type).data;
  const ownCategory = categoryOfType(typed);
  const category = stated ?? ownCategory;
  // A type belongs to one category, so it fits exactly when that is the one
  // the fill ends with.
  return { category, type: ownCategory === category ? typed : undefined };
}

/**
 * Only the fields that parse, and none that is absent: a bad value costs
 * that field, never the fill.
 */
function validFill(candidate: Record<string, unknown>): LinkFill {
  const fill: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(linkFillSchema.shape)) {
    const parsed = schema.safeParse(candidate[key]);
    if (parsed.success && parsed.data !== undefined) fill[key] = parsed.data;
  }
  return linkFillSchema.parse(fill);
}

/**
What a read's extraction fills.
*/
export function fillFromExtracted(extracted: ExtractedProduct): LinkFill {
  // The brand's name for it, not the page's title (design 364 §6).
  const name =
    extracted.name === undefined
      ? undefined
      : cleanName(extracted.name, extracted.brand);
  return validFill({
    ...extracted,
    name,
    ...categoryAndType(extracted.categoryHint, extracted.type),
  });
}

/**
 * The product row's facts F reads, as `fillFromProduct` takes them: the
 * canonical brand and name, and the columns enrichment and corrections
 * keep. Null or absent is "not stated", as on the row.
 */
export interface ProductFacts {
  brand: string;
  name: string;
  categoryHint?: string | null | undefined;
  type?: string | null | undefined;
  layer?: string | null | undefined;
  weight?: string | null | undefined;
  fabric?: string | null | undefined;
  windResistant?: boolean | null | undefined;
  waterResistant?: boolean | null | undefined;
}

/**
 * What a catalogue hit fills: the product as it stands, a person's edits
 * and corrections included, rather than what a page once said.
 */
export function fillFromProduct(product: ProductFacts): LinkFill {
  return validFill({
    ...product,
    ...categoryAndType(product.categoryHint, product.type),
  });
}

/**
 * A stored extraction, read back: the column is text, so it is `unknown`
 * until the contract says otherwise. Unreadable is nothing to fill.
 */
export function storedExtraction(raw: string | null): ExtractedProduct {
  try {
    const parsed = extractedProductSchema.safeParse(JSON.parse(String(raw)));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}
