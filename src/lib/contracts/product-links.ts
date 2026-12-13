/**
 * The closed vocabularies of a product's links, codes and match decisions
 * (design 364), shared by the schema and the modules that write them.
 */

/**
 * What a page's offers said at its last read. Only "out of stock" changes
 * a pick (`linkRoles`): a link with no word on it is not taken to be sold
 * out.
 */
export const LINK_AVAILABILITIES = ["in_stock", "out_of_stock"] as const;
export type LinkAvailability = (typeof LINK_AVAILABILITIES)[number];

/**
 * The kinds of product code the ladder reads (design 364 §4): a GTIN of
 * any length, the manufacturer's part number, the shop's SKU and the
 * style a variant belongs to (`productGroupID`).
 */
export const PRODUCT_CODE_KINDS = ["gtin", "mpn", "sku", "group"] as const;

/**
 * Where a code's mapping came from (design 364 §4): the brand's own page,
 * or any other. A brand page's code replaces another page's mapping; a
 * mapping from another page never replaces a brand page's.
 */
export const PRODUCT_CODE_SOURCES = ["brand", "other"] as const;
export type ProductCodeSource = (typeof PRODUCT_CODE_SOURCES)[number];

/**
Where a match was asked: a pasted link's read, or a save that would create.
*/
export const MATCH_PATHS = ["read", "save"] as const;
export type MatchPath = (typeof MATCH_PATHS)[number];

/**
 * Which rule answered (design 364 §5): a trusted code, the identity as
 * today, no product of the brand close enough to ask about, the model,
 * or the model's fallback to a new product. And two outcomes that are not
 * a match (§3): a brand's page named a product as another of the brand is
 * already named, kept for the merging #392 will do; and a brand's page
 * renamed a product, with its old name and its new.
 */
export const MATCH_RULES = [
  "code",
  "exact",
  "far",
  "model",
  "fallback",
  "name_taken",
  "renamed",
] as const;
export type MatchRule = (typeof MATCH_RULES)[number];
