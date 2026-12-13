import type { LinkAvailability } from "../../../lib/contracts/product-links";

/**
 * What `linkRoles` needs to know about one of a product's links: a row of
 * `product_links`, or as much of one as a caller has. A field left out is
 * one the row holds as null: never read, or never pinned.
 */
export interface KnownLink {
  readonly id: string;
  readonly url: string;
  readonly domain: string;
  readonly firstSeenAt: number;
  readonly lastReadAt?: number | null;
  readonly readOk?: boolean | null;
  readonly availability?: LinkAvailability | null;
  readonly pinnedAt?: number | null;
}

/**
 * The two jobs a product's links do (design 364 §2): `reads` is the page
 * enrichment reads for name and fabric, `shows` the page a product
 * surface opens. Both are undefined only for a product with no links.
 */
export interface LinkRoles<Link extends KnownLink = KnownLink> {
  readonly reads: Link | undefined;
  readonly shows: Link | undefined;
}

/**
 * Pick a product's `reads` and `shows` links, each by the first rule that
 * finds one:
 *
 * | role    | pick, in order                                                                     |
 * | ------- | ---------------------------------------------------------------------------------- |
 * | `reads` | pinned; brand link not known to fail; retailer link read OK; oldest link           |
 * | `shows` | pinned; brand link read OK and in stock; retailer likewise; brand link; oldest link |
 *
 * Among several links a rule finds, the one read last wins, then the one
 * seen last. "In stock" is "not out of stock": a page whose offers said
 * nothing is not taken to be sold out. A brand link not yet read is what
 * the product reads, so a brand's page that arrives after a retailer's is
 * read once (design 364 §3, `requestReread`); one that fails gives the
 * pick back. It is shown only once it has read OK.
 *
 * **Derived at the time of asking, never stored.** Whether a link is the
 * brand's is its domain looked up in `brandDomains` now (`isBrandDomain`),
 * so a change to a
 * brand's list changes every product's roles and rewrites none. The
 * viewer's region plays no part (owner, 2026-12-08, call 6).
 */
export function linkRoles<Link extends KnownLink>(
  links: readonly Link[],
  brandDomains: ReadonlySet<string>,
): LinkRoles<Link> {
  const isBrand = (link: Link) => isBrandDomain(link.domain, brandDomains);
  const readOk = links.filter((link) => link.readOk === true);
  const inStock = readOk.filter((link) => link.availability !== "out_of_stock");
  const pinned = latest(
    links.filter((link) => typeof link.pinnedAt === "number"),
  );
  const oldest = links.toSorted(bySeen)[0];
  return {
    reads:
      pinned ??
      latest(links.filter((link) => isBrand(link) && link.readOk !== false)) ??
      // A retailer's: a brand link read OK was taken by the rule above.
      latest(readOk) ??
      oldest,
    shows:
      pinned ??
      latest(inStock.filter((link) => isBrand(link))) ??
      // A retailer's: a brand link in stock was taken by the rule above.
      latest(inStock) ??
      latest(links.filter((link) => isBrand(link))) ??
      oldest,
  };
}

/**
 * Whether a link's domain (in `domainOf`'s form) is one of the brand's:
 * on the list, or under a domain on it. A brand's subdomains are its own
 * (`eu.patagonia.com`, `na.icebreaker.com`), and a domain is never
 * matched by a suffix that is not a whole label (`notpatagonia.com`).
 */
export function isBrandDomain(
  domain: string,
  brandDomains: ReadonlySet<string>,
): boolean {
  return domainAndParents(domain).some((one) => brandDomains.has(one));
}

/**
 * A domain and each it sits under, nearest first: "eu.janji.com",
 * "janji.com", "com". A brand's list names its home domain, and its
 * subdomains are its own.
 */
export function domainAndParents(domain: string): string[] {
  const labels = domain.split(".");
  return labels.map((_, index) => labels.slice(index).join("."));
}

/**
The last read of `links`, then the last seen; undefined for none.
*/
function latest<Link extends KnownLink>(
  links: readonly Link[],
): Link | undefined {
  return links.toSorted(byRecency)[0];
}

/**
 * Newest first: by when it was pinned, then read, then seen, then id, so
 * that two links alike in every time still come out in one order.
 */
function byRecency(a: KnownLink, b: KnownLink): number {
  return (
    (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) ||
    (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0) ||
    b.firstSeenAt - a.firstSeenAt ||
    b.id.localeCompare(a.id)
  );
}

/**
Oldest first, then by id.
*/
function bySeen(a: KnownLink, b: KnownLink): number {
  return a.firstSeenAt - b.firstSeenAt || a.id.localeCompare(b.id);
}
