import type { PrimaryCoreDb } from "../../../env";
import type { ExtractedProduct } from "../../../lib/contracts";
import { domainOf } from "../../../lib/domain";
import { addProductLink, brandOfDomain, recordLinkRead } from "../links";
import { brandNamed } from "./brands";
import { mapCodes, trustedCodes } from "./codes";
import { matchProduct, type MatchDeps } from "./decide";

/**
 * A pasted link's read, after the ladder: the link as pasted, the page it
 * landed on, and what the page said.
 */
export interface PageRead {
  url: string;
  landed: string;
  extracted: ExtractedProduct;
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
 * The existing product a read page is, if any (design 364 §5), made the
 * page's: its link added, its trusted codes mapped, and what the read
 * found recorded on the link. Undefined for new, or for a brand nobody has
 * typed yet: a shop's page never adds a brand.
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
  const isBrandPage = listed !== undefined;
  const codes = extracted.codes ?? [];
  const { product } = await matchProduct(
    db,
    {
      brandId: brand.id,
      brandName: brand.name,
      name: extracted.name ?? "",
      domain,
      isBrandPage,
      categoryHint: extracted.categoryHint,
      type: extracted.type,
      composition: extracted.fabricComposition?.verbatim,
      codes,
    },
    deps,
  );
  if (product === undefined) return;
  await addProductLink(db, product, page.url);
  await mapCodes(db, brand.id, product.id, trustedCodes(codes, isBrandPage));
  await recordLinkRead(db, product, page.url, {
    ok: true,
    availability: extracted.availability,
  });
  return product;
}
