import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import {
  brandDomains,
  brands,
  productLinks,
  products,
} from "../../../db/schema-core";
import { domainOf } from "../../../lib/domain";
import type { LinkAvailability } from "../../../lib/contracts/product-links";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { rowWhere } from "../../../lib/sql/row-where";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { domainAndParents, linkRoles, type LinkRoles } from "./roles";
import { urlKey } from "./url-key";

/**
A handle for a read alone: the primary or a replica.
*/
type ReadDb = Pick<PrimaryCoreDb, "select" | "batch">;
export type ProductLinkRow = typeof productLinks.$inferSelect;

/**
 * The product a link belongs to: its id, and its brand, whose domains
 * decide its roles. Every caller holds the row already, so the brand is
 * not read again.
 */
export type ProductRef = Readonly<{ id: string; brandId: string }>;

/**
 * The most links a product keeps (design 364 §2). Past it a new link is
 * not kept: ten pages of one product is already more than its roles can
 * use, and the cap keeps a product's links one small read.
 */
export const MAX_LINKS_PER_PRODUCT = 10;

/**
 * Tie a link to a product (design 364 §2): a save, a read or a Desk
 * correction named it. One row a page (`urlKey`), so the same page pasted
 * again changes nothing; a link with no https domain, or one past
 * `MAX_LINKS_PER_PRODUCT`, is not kept.
 *
 * Then `source_url` follows the `reads` pick (`followReads`), so a Worker
 * rolled back to before `product_links` still reads the right page; the
 * answer is the `source_url` it now holds (undefined for no such product).
 *
 * **The cap is read, then written.** Two saves at once can each see nine
 * and make it eleven, which costs a row, not a wrong answer; holding it
 * in SQL would cost every save a statement it never needs.
 */
export async function addProductLink(
  db: PrimaryCoreDb,
  product: ProductRef,
  url: string,
  now = nowSeconds(),
): Promise<string | null | undefined> {
  const domain = domainOf(url);
  if (domain === undefined) return followReads(db, product);
  const kept = await db.$count(
    productLinks,
    eq(productLinks.productId, product.id),
  );
  if (kept < MAX_LINKS_PER_PRODUCT) {
    // batch-unguarded -- a page already linked is this one and keeps its
    // first url; followReads re-reads the links and is held to them as
    // read, so nothing after hangs on the row being new
    await db
      .insert(productLinks)
      .values({
        id: newUlid(),
        productId: product.id,
        url,
        urlKey: urlKey(url),
        domain,
        firstSeenAt: now,
      })
      .onConflictDoNothing();
  }
  return followReads(db, product);
}

/**
 * The Desk's link correction (R48·130, design 364 §2): the link a runner
 * filed and an operator applied is the product's, ahead of every pick its
 * reads would make. Kept past the cap, since one a person chose is the one
 * link that must stay, and pinned now, so the newest pin is the pick.
 *
 * A statement for the correction's own batch, landing only if `onlyIf`
 * holds as it runs (`rowWhere`), so the pin and the applied value are one
 * write. Undefined for a link with no https domain, which no row can hold.
 */
export function pinLinkWhere(
  db: PrimaryCoreDb,
  productId: string,
  url: string,
  onlyIf: SQL,
  now = nowSeconds(),
) {
  const domain = domainOf(url);
  if (domain === undefined) return;
  const row = {
    id: newUlid(),
    productId,
    url,
    urlKey: urlKey(url),
    domain,
    firstSeenAt: now,
    pinnedAt: now,
  };
  // batch-unguarded -- held to the caller's own condition (`onlyIf`), so a
  // miss is the correction not applying, which its caller reports
  return db
    .insert(productLinks)
    .select(rowWhere(productLinks, row, onlyIf))
    .onConflictDoUpdate({
      target: [productLinks.productId, productLinks.urlKey],
      // The link as the Desk wrote it: one page's key can hold another
      // link (`?id=new` for `?id=old`), and a shop may name its product in
      // the query. The domain is the key's own host, so it cannot differ.
      set: { url, pinnedAt: now },
    });
}

/**
 * What a read of one of a product's links found (design 364 §2): whether
 * it read, when, and what its offers said. Changes the product's roles,
 * so `source_url` follows. A link the product does not have is no row,
 * and changes nothing but the follow.
 */
export async function recordLinkRead(
  db: PrimaryCoreDb,
  product: ProductRef,
  url: string,
  read: Readonly<{ ok: boolean; availability?: LinkAvailability | undefined }>,
  now = nowSeconds(),
): Promise<void> {
  await db
    .update(productLinks)
    .set({
      readOk: read.ok,
      lastReadAt: now,
      availability: read.availability ?? sql`NULL`,
    })
    .where(ofProductPage(product.id, url));
  await followReads(db, product);
}

/**
 * Let go of a link: it landed somewhere denied, or on its shop's home
 * page (R-176, `isHomeLanding`), so nothing it says is the product's. The
 * next pick takes over, or the product has none.
 */
export async function dropProductLink(
  db: PrimaryCoreDb,
  product: ProductRef,
  url: string,
): Promise<void> {
  await db.delete(productLinks).where(ofProductPage(product.id, url));
  await followReads(db, product);
}

/**
 * A product's links and its roles (`linkRoles`), read in one round trip
 * with its brand's domains.
 */
export async function linkRolesOf(
  db: ReadDb,
  product: ProductRef,
): Promise<LinkRoles<ProductLinkRow>> {
  const { links, domains } = await linksOf(db, product);
  return linkRoles(links, domains);
}

async function linksOf(db: ReadDb, product: ProductRef) {
  const [links, domains] = await db.batch([
    db
      .select()
      .from(productLinks)
      .where(eq(productLinks.productId, product.id)),
    domainsOfBrand(db, product.brandId),
  ]);
  return { links, domains: new Set(domains.map((row) => row.domain)) };
}

/**
 * Whether a link is the page a product reads (design 364 §2): a finished
 * read is applied to a product only from that page, so a retailer's read
 * never overwrites what the brand's own page said. Compared by `urlKey`,
 * as links are kept. A product that is not there has no pick.
 */
// fallow-ignore-next-line code-duplication -- a drizzle read of products' own tables; it rhymes with feed, runs and onboarding reads only in query shape
export async function isReadsPick(
  db: PrimaryCoreDb,
  productId: string,
  url: string,
): Promise<boolean> {
  const brandId = await firstColumnWhere(
    db,
    products,
    products.brandId,
    eq(products.id, productId),
  );
  const { reads } = await linkRolesOf(db, {
    id: productId,
    brandId: String(brandId),
  });
  return reads !== undefined && urlKey(reads.url) === urlKey(url);
}

/**
 * A brand's own domains, for a match decision on a page of the brand's
 * (design 364 §4–5).
 */
export async function brandDomainsOf(
  db: ReadDb,
  brandId: string,
): Promise<ReadonlySet<string>> {
  const rows = await domainsOfBrand(db, brandId);
  return new Set(rows.map((row) => row.domain));
}

// fallow-ignore-next-line code-duplication -- a one-column select of a brand's domains; it rhymes with invites.ts codeStanding only in token shape, two unrelated tables
function domainsOfBrand(db: ReadDb, brandId: string) {
  return db
    .select({ domain: brandDomains.domain })
    .from(brandDomains)
    .where(eq(brandDomains.brandId, brandId));
}

/**
 * The most labels of a host `brandOfDomain` looks up: the longest curated
 * brand domain has three (`adidas.com.au`), and six leaves room for a
 * listed subdomain of one (`eu.shop.adidas.com.au`).
 */
export const BRAND_DOMAIN_LABELS = 6;

/**
 * The brand whose own site a host is (design 364 §5): a link's domain on
 * brand B's list makes the brand B, whatever the page's `brand` says. The
 * nearest listed domain wins, so a subdomain one brand lists is that
 * brand's though another lists the parent.
 *
 * **A host is looked up by its last `BRAND_DOMAIN_LABELS` labels**, the
 * nearest of those first, so a host of any length is one lookup of at most
 * that many domains: `a.b.c.d.e.f.eu.janji.com` is janji's.
 */
export async function brandOfDomain(
  db: ReadDb,
  domain: string,
): Promise<Readonly<{ id: string; name: string }> | undefined> {
  const candidates = domainAndParents(domain).slice(-BRAND_DOMAIN_LABELS);
  const rows = await db
    // fallow-ignore-next-line code-duplication -- a drizzle read of products' own tables; it rhymes with feed, runs and onboarding reads only in query shape
    .select({ domain: brandDomains.domain, id: brands.id, name: brands.name })
    .from(brandDomains)
    .innerJoin(brands, eq(brands.id, brandDomains.brandId))
    // in-list-bounded -- at most BRAND_DOMAIN_LABELS entries, the host's
    // last labels
    .where(inArray(brandDomains.domain, candidates));
  const nearest = candidates
    .map((one) => rows.find((row) => row.domain === one))
    .find((row) => row !== undefined);
  return nearest === undefined
    ? undefined
    : { id: nearest.id, name: nearest.name };
}

/**
 * `source_url` set to the `reads` pick, or cleared when there is none,
 * and what it now holds returned. Expand→contract (design 364, owner
 * call 3): while the column lives, it says what a Worker that knows only
 * it should read.
 *
 * **Only from the links it read.** The pick is made in code, between the
 * read and this write, and a link written in that gap (a Desk pin, which
 * sets `source_url` itself, another save, a read) would be undone by a
 * stale pick. So `source_url` takes the pick only while the product's
 * links are as read (`linksUnchanged`), and is otherwise left as it is:
 * that later link write runs its own `followReads` after it, from links
 * that include it, so leaving it is the right answer, not a lost one. A
 * `CASE` rather than a WHERE, so the answer is still what the row holds.
 */
async function followReads(
  db: PrimaryCoreDb,
  product: ProductRef,
): Promise<string | null | undefined> {
  const { links, domains } = await linksOf(db, product);
  const { reads } = linkRoles(links, domains);
  const [row] = await db
    .update(products)
    .set({
      sourceUrl: sql`case when ${linksUnchanged(product.id, links)} then ${orSqlNull(reads?.url)} else ${products.sourceUrl} end`,
    })
    .where(eq(products.id, product.id))
    .returning({ sourceUrl: products.sourceUrl });
  return row?.sourceUrl;
}

/**
 * Whether a product's links are still those read: as many, and none
 * touched since. Every link write leaves a mark a later one can see: an
 * insert is a row and a `first_seen_at`, a read a `last_read_at`, a pin a
 * `pinned_at`, a drop one row fewer. Two writes in one second can hide
 * each other, which costs a stale pick until the product's next link
 * write.
 */
function linksUnchanged(
  productId: string,
  links: readonly ProductLinkRow[],
): SQL {
  const touched = Math.max(0, ...links.map((link) => lastTouched(link)));
  return sql`(select count(*), coalesce(max(max(${productLinks.firstSeenAt}, coalesce(${productLinks.lastReadAt}, 0), coalesce(${productLinks.pinnedAt}, 0))), 0) from ${productLinks} where ${productLinks.productId} = ${productId}) = (${links.length}, ${touched})`;
}

function lastTouched(link: ProductLinkRow): number {
  return Math.max(link.firstSeenAt, link.lastReadAt ?? 0, link.pinnedAt ?? 0);
}

function ofProductPage(productId: string, url: string) {
  return and(
    eq(productLinks.productId, productId),
    eq(productLinks.urlKey, urlKey(url)),
  );
}
