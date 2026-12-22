/**
 * A garment's product link, if it may still be shown (design 163).
 *
 * **The one read every surface asks.** Garment detail, kit detail D and
 * the public kit page all show a runner's link, and each must drop the
 * same links: one that does not parse, one that is not https, and one
 * whose domain an operator has denied — since it was saved, too, which is
 * the case a check at save cannot cover. /kit once read the denylist
 * itself; a second copy of the rule is one that can disagree, and the
 * disagreement is a denied link on the open web.
 *
 * Server-only: the denylist is in D1. The anchor itself is `ui`'s
 * `ProductLink`, which takes what this returns.
 */
import type { drizzle } from "drizzle-orm/d1";

import { domainOf, linkDomainOf } from "../../lib/domain";
import { isUnconfirmed } from "../account/verification";
import { isSweepOwed } from "../enrichment";
import type { ProductForDetail } from "../products";
import { urlKey } from "../products/links";
import { deniedLinksOf } from "../safety/rules";
import { isTapListPlaceholder } from "./tap-list-placeholder";

type Db = ReturnType<typeof drizzle>;

/**
 * What enrichment made of a garment's link, as E's one line under it says
 * (round 43 #94). `source` is the domain of the page that was read — the
 * product's first pasted link, which may be another runner's — or
 * `undefined` when that domain is denied, and the line names no site.
 */
export type LinkOutcome =
  | Readonly<{ kind: "found"; source: string | undefined }>
  | Readonly<{ kind: "nothing"; source: string | undefined }>
  | Readonly<{
      kind: "unread";
      source: string | undefined;
      isRetrying: boolean;
    }>
  | Readonly<{ kind: "mismatch" }>
  | Readonly<{ kind: "reading" }>
  | Readonly<{ kind: "noIdentity" }>
  | Readonly<{ kind: "unconfirmed" }>
  | Readonly<{ kind: "noProduct" }>;

/**
 * Garment detail's link, its outcome, and the site its specs came from
 * (design 163). `link` is the shared read's answer, so a denied link is
 * absent and so is its line (round 43 #95). `specSource` is for the
 * composition kicker, which names its source whether or not this garment
 * carries a link of its own.
 */
export interface LinkDetail {
  readonly link: string | undefined;
  readonly outcome: LinkOutcome | undefined;
  readonly specSource: string | undefined;
}

type Extraction = ProductForDetail["extraction"];

/**
 * Why a garment with no product had nothing read. A brand and a model are
 * what make a product, and "no brand" wins over "unconfirmed" (round 43
 * #94): confirming would still read nothing. A confirmed runner's piece
 * with both has no product for a cause the line does not name (#2135): the
 * day's new products were spent, or its name is refused or empty once
 * normalized.
 */
async function unlinkedOutcome(
  db: Db,
  garment: GarmentForLink,
): Promise<LinkOutcome> {
  const hasIdentity =
    (garment.brand ?? "").trim() !== "" && !isTapListPlaceholder(garment);
  if (!hasIdentity) return { kind: "noIdentity" };
  return (await isUnconfirmed(db, garment.userId))
    ? { kind: "unconfirmed" }
    : { kind: "noProduct" };
}

/**
 * A linked product's outcome. `none` reads as `reading`: a product with a
 * link and no claim is one whose claim failed, and the next save asks
 * again.
 *
 * `mismatch` is this garment's own link read and set aside, on a product
 * with no specs from any other (#2133). A garment with another link than
 * the one set aside is not told its page doesn't match.
 */
function linkedOutcome(
  extraction: Extraction,
  source: string | undefined,
  link: string,
): LinkOutcome {
  switch (extraction.status) {
    case "done": {
      if (extraction.hasSpecs) return { kind: "found", source };
      const { setAsideUrl } = extraction;
      return setAsideUrl !== undefined && urlKey(setAsideUrl) === urlKey(link)
        ? { kind: "mismatch" }
        : { kind: "nothing", source };
    }
    case "failed": {
      // The line says it is trying again exactly while the sweep owes it
      // a retry: inside its first day and under the try cap (#881).
      return { kind: "unread", source, isRetrying: isSweepOwed(extraction) };
    }
    default: {
      return { kind: "reading" };
    }
  }
}

type GarmentForLink = Readonly<{
  id: string;
  userId: string;
  category: string;
  name: string;
  brand: string | null;
  productUrl: string | null;
}>;

/**
 * Garment detail's link and what came of it, in one `deniedLinksOf` for
 * the garment's link and the page its product read — so a link that lands
 * somewhere denied is absent here, and F's Edit opens on the denied error
 * (`storedLinkErrors`), as for one typed there (R-176).
 */
export async function linkDetailOf(
  db: Db,
  garment: GarmentForLink,
  extraction: Extraction | undefined,
): Promise<LinkDetail> {
  const denied = await deniedLinksOf(db, [
    garment.productUrl ?? undefined,
    extraction?.sourceUrl,
  ]);
  // No branch for a source with no domain: it is `undefined` either way.
  const specSource = denied.has(String(extraction?.sourceUrl))
    ? undefined
    : domainOf(extraction?.sourceUrl);
  const link = garment.productUrl ?? undefined;
  if (linkDomainOf(link) === undefined || denied.has(String(link))) {
    return { link: undefined, outcome: undefined, specSource };
  }
  const outcome =
    extraction === undefined
      ? await unlinkedOutcome(db, garment)
      : linkedOutcome(extraction, specSource, String(link));
  return { link: String(garment.productUrl), outcome, specSource };
}

/**
 * The links of these garments that may be shown, keyed by garment id; a
 * garment with none to show is absent. One read of the landings and one
 * of the denylist for the whole batch, on the caller's handle — a page's
 * replica (owner Q4). A link that lands somewhere denied is absent like
 * one typed there (R-176).
 */
export async function allowedLinksOf(
  db: Db,
  garments: readonly Readonly<{ id: string; productUrl: string | null }>[],
): Promise<Map<string, string>> {
  const denied = await deniedLinksOf(
    db,
    garments.map((garment) => garment.productUrl ?? undefined),
  );
  const allowed = new Map<string, string>();
  for (const { id, productUrl } of garments) {
    if (
      linkDomainOf(productUrl ?? undefined) === undefined ||
      denied.has(String(productUrl))
    ) {
      continue;
    }
    allowed.set(id, String(productUrl));
  }
  return allowed;
}
