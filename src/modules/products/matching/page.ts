import type { PrimaryCoreDb } from "../../../env";
import type { ExtractedProduct } from "../../../lib/contracts";
import { domainOf } from "../../../lib/domain";
import { brandOfDomain } from "../links";
import { brandNamed } from "./brands";
import { matchProduct, type MatchDeps } from "./decide";

/**
 * A pasted link's read, after the ladder: the page it landed on, what the
 * page said, and the id its decision is logged under.
 */
export interface PageRead {
  /**
   * The page's landed address, or undefined when it is not known (a page
   * stored before its read kept the landing): an unknown landing is no
   * brand's page, so only its GTINs are trusted and its brand is the one
   * it names.
   */
  landed: string | undefined;
  extracted: ExtractedProduct;
  /**
   * The decision row's id, made from the read's (`MatchDeps.decisionId`),
   * so a redelivered read logs its decision once.
   */
  decisionId: string;
}

/**
 * How a read matches (design 364 §5): nobody waits on it, so the model
 * may take longer than a save's 3 s, and it is switched off until its
 * eval passes.
 */
const READ_MATCH: MatchDeps = {
  path: "read",
  model: undefined,
  timeoutMs: 10_000,
};

/**
 * The existing product a read page is, if any (design 364 §5). Undefined
 * for new, or for a brand nobody has typed yet: a shop's page never adds
 * a brand.
 *
 * **It changes no product**: the decision is logged, and nothing else is
 * written. A paste is not a save, and its runner may not be confirmed, so
 * the page becomes the product's link, and its codes the product's, only
 * when a save names the product (`resolveProduct`, `applyReadTo`).
 *
 * **A domain on a brand's list makes the brand**, whatever the page's
 * `brand` says, and only then are its style numbers trusted.
 */
export async function matchPage(
  db: PrimaryCoreDb,
  page: PageRead,
  deps: MatchDeps = READ_MATCH,
) {
  const { extracted } = page;
  const domain = domainOf(page.landed);
  const listed =
    domain === undefined ? undefined : await brandOfDomain(db, domain);
  const brand =
    listed ??
    (extracted.brand === undefined
      ? undefined
      : await brandNamed(db, extracted.brand));
  if (brand === undefined) return;
  const { product } = await matchProduct(
    db,
    {
      brandId: brand.id,
      brandName: brand.name,
      name: extracted.name ?? "",
      domain,
      isBrandPage: listed !== undefined,
      categoryHint: extracted.categoryHint,
      type: extracted.type,
      composition: extracted.fabricComposition?.verbatim,
      codes: extracted.codes ?? [],
    },
    { ...deps, decisionId: page.decisionId },
  );
  return product;
}
