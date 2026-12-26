import { and, eq, inArray, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import type { PrimaryCoreDb } from "../../../env";
import {
  brands,
  linkReads,
  productLinks,
  products,
} from "../../../db/schema-core";
import {
  productLinkSchema,
  type ExtractedProduct,
} from "../../../lib/contracts";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { didClaim } from "../../../lib/sql/claim";
import { readInChunks } from "../../../lib/chunked";
import { abandonedBefore } from "../abandon";
import type { EnrichmentMessage } from "../queue-messages";
import { claimRunnerRequest } from "../spend-limit";
import { urlKey } from "../../products/links";
import {
  fillFromExtracted,
  fillFromProduct,
  storedExtraction,
  type LinkFill,
  type ProductFacts,
} from "./fill";
import { readStateOf, type ReadState } from "./state";

type Db = ReturnType<typeof drizzle>;
type ReadRow = typeof linkReads.$inferSelect;

/**
What a link's read gives F or a draft now: its state and the fields it fills.
*/
export interface StartingValues {
  state: ReadState;
  values: LinkFill;
}

/**
 * A pasted link, answered (design 318). `unread` is a link that was not
 * read and will not be: not a link, denied, over the runner's count, or a
 * failure here. F stays hand-entry, and nothing was claimed or written.
 * Over the count, `until` is when the runner's window ends, in epoch
 * seconds: when their reads come back.
 */
export type LinkRead =
  | (StartingValues & { readId: string })
  | {
      readId?: undefined;
      state: "unread";
      reason: "not-a-link" | "denied" | "failed";
    }
  | {
      readId?: undefined;
      state: "unread";
      reason: "over-limit";
      until: number;
    };

export interface ReadLinkDeps {
  /**
  The shape of `env.ENRICHMENT_QUEUE.send`, so a test can hand in a spy.
  */
  queue: { send: (message: EnrichmentMessage) => Promise<unknown> };
  captureException: (error: unknown, context: Record<string, string>) => void;
  /**
   * Safety's `isDeniedLink`, passed in: enrichment importing safety would
   * close a cycle through ops (`EnrichmentDeps.isLandingDenied`'s reason).
   */
  isDenied: (url: string) => Promise<boolean>;
}

/**
 * Read a pasted link (Design 390.1). A link whose read named a product is
 * a catalogue hit and fills from the product; a finished read fills from
 * what it found; a miss claims a read, counted against the runner's day
 * (`claimRunnerRequest`), and queues it.
 *
 * **Never throws** (law 5): a read is a convenience over a form the runner
 * can always fill by hand, so a failure here answers `unread`.
 *
 * **The row, then the send** (law 8c): the `pending` row is the durable
 * "this link owes a read", and the hourly sweep re-sends one whose message
 * was lost. A count refused claims nothing, so the paste leaves no row.
 */
export async function readProductLink(
  db: PrimaryCoreDb,
  url: string,
  userId: string,
  deps: ReadLinkDeps,
  now = nowSeconds(),
): Promise<LinkRead> {
  try {
    const link = productLinkSchema.safeParse(url);
    if (!link.success) return { state: "unread", reason: "not-a-link" };
    if (await deps.isDenied(link.data)) {
      return { state: "unread", reason: "denied" };
    }
    const existing = await readRowOf(db, link.data);
    if (existing !== undefined && !isOwedAgain(existing, now)) {
      return { readId: existing.id, ...(await answerOf(db, existing, now)) };
    }
    const allowance = await claimRunnerRequest(db, userId, now);
    if (!allowance.isAllowed) {
      return { state: "unread", reason: "over-limit", until: allowance.until };
    }
    const readId = await claimRead(db, link.data, existing, now);
    if (readId === undefined) {
      // Another paste claimed it between the read and the claim: its row
      // is the answer, and this one spent its count for nothing, which a
      // race costs once.
      const theirs = await readRowOf(db, link.data);
      return theirs === undefined
        ? { state: "unread", reason: "failed" }
        : { readId: theirs.id, ...(await answerOf(db, theirs, now)) };
    }
    await sendRead(deps, readId);
    return { readId, state: "pending", values: {} };
  } catch (error) {
    deps.captureException(error, { surface: "link-read" });
    return { state: "unread", reason: "failed" };
  }
}

/**
 * A read that gave nothing is asked again only once its first day is over:
 * one that failed, or one that finished with no name and names no product
 * (#1896). That one read a page that was not the product's, such as a
 * holding page, and would answer every later paste of the link with it.
 *
 * The day is the wait a failed product is (`requestEnrichment`). It failed on a page that
 * refused or answered nothing readable, or landed somewhere it should not
 * have, so a paste inside the day would only fetch the same page sooner:
 * the queue's retries were its retries, and nothing re-sends it.
 */
function isOwedAgain(row: ReadRow, now: number): boolean {
  return (
    (row.status === "failed" || isNamelessRead(row)) &&
    row.createdAt <= abandonedBefore(now)
  );
}

/**
 * A finished read whose own answer has no name, on a link that names no
 * product: there is nothing for a save to use. The seeded rows, which hold
 * no answer, always name a product.
 */
function isNamelessRead(row: ReadRow): boolean {
  return (
    row.status === "done" &&
    row.productId === null &&
    storedExtraction(row.extracted).name === undefined
  );
}

export async function readRowOf(
  db: Db,
  url: string,
): Promise<ReadRow | undefined> {
  const [row] = await db
    .select()
    .from(linkReads)
    .where(eq(linkReads.url, url))
    .limit(1);
  return row;
}

/**
 * The read's row made `pending` and its id, or nothing when another paste
 * got there first: a new row inserted only if the link has none, or one
 * that gave nothing (`isOwedAgain`) claimed back from the status it had.
 */
async function claimRead(
  db: PrimaryCoreDb,
  url: string,
  existing: ReadRow | undefined,
  now: number,
): Promise<string | undefined> {
  if (existing !== undefined) {
    const wasClaimed = await didClaim(
      db,
      linkReads,
      { id: linkReads.id, status: linkReads.status },
      existing.id,
      [existing.status],
      // A fresh page: the one it failed on may have been the shop's bad
      // day, so it is fetched again rather than read back.
      {
        status: "pending",
        claimedAt: now,
        createdAt: now,
        tries: sql`NULL`,
        snapshotR2Key: sql`NULL`,
        landedUrl: sql`NULL`,
        extracted: sql`NULL`,
        rung: sql`NULL`,
      },
    );
    return wasClaimed ? existing.id : undefined;
  }
  const [inserted] = await db
    .insert(linkReads)
    .values({
      id: newUlid(),
      url,
      status: "pending",
      claimedAt: now,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: linkReads.id });
  return inserted?.id;
}

async function sendRead(deps: ReadLinkDeps, readId: string): Promise<void> {
  try {
    await deps.queue.send({ type: "read-link", readId });
  } catch (error) {
    deps.captureException(error, { surface: "link-read-send", readId });
  }
}

async function answerOf(
  db: Db,
  row: ReadRow,
  now: number,
): Promise<StartingValues> {
  const hits = await productHitsOf(db, productIdsOf([row]));
  return answerFor(row, hits, now);
}

/**
 * What one read fills now, for F's polling (`startingValuesForMany` for a
 * list). A read id that names no row is a miss.
 */
export async function startingValuesFor(
  db: Db,
  readId: string,
  now = nowSeconds(),
): Promise<StartingValues> {
  const many = await startingValuesForMany(db, [readId], now);
  return many.get(readId) ?? { state: "missed", values: {} };
}

/**
 * What many reads fill now, in two reads however many there are: the
 * reads, then the products the hits name. For the bulk paste's draft list
 * (24b, design 319).
 */
export async function startingValuesForMany(
  db: Db,
  readIds: readonly string[],
  now = nowSeconds(),
): Promise<Map<string, StartingValues>> {
  const ids = [...new Set(readIds)];
  const rows = await readInChunks(ids, (chunk) =>
    db.select().from(linkReads).where(inArray(linkReads.id, chunk)),
  );
  return valuesOfRows(db, rows, now);
}

async function valuesOfRows(
  db: Db,
  rows: readonly ReadRow[],
  now: number,
): Promise<Map<string, StartingValues>> {
  const hits = await productHitsOf(db, productIdsOf(rows));
  return new Map(
    rows.map((row): [string, StartingValues] => [
      row.id,
      answerFor(row, hits, now),
    ]),
  );
}

/**
The products the reads name, for the one read of them.
*/
function productIdsOf(rows: readonly ReadRow[]): string[] {
  return rows
    .map((row) => row.productId)
    .filter((id): id is string => id !== null);
}

/**
 * A product a read names: its facts, the keys of its links whose last
 * read did not go to it (`read_ok` false), and whether its own last read
 * ended with a page.
 */
interface ProductHit {
  facts: ProductFacts;
  notItsOwn: Set<string>;
  hasPage: boolean;
}

/**
 * One read's answer, from the products its batch found. A read that names
 * no product looks up `"null"`, which no id is.
 *
 * **A product that set the link aside is no catalogue hit** (#2279): the
 * read names the first product a save gave it, and a runner may save a
 * link under a name of their own that its page does not agree with. That
 * product is theirs, not the page's, so the read fills from what it
 * found, as it does for a hidden product.
 *
 * **`read_ok` alone does not say so**: it is false for a page that would
 * not come too, and a shop that refuses us is where the product's facts
 * are all there is. A page was set aside only if one was read, by this
 * read (`done`) or by the product's own, which leaves the product `done`
 * where a page that would not come leaves it `failed`. A product `done`
 * from another of its links is taken as having read this one.
 */
function answerFor(
  row: ReadRow,
  hits: ReadonlyMap<string, ProductHit>,
  now: number,
): StartingValues {
  const hit = hits.get(String(row.productId));
  const product =
    hit === undefined || isSetAside(row, hit) ? undefined : hit.facts;
  const extracted = storedExtraction(row.extracted);
  const values =
    product === undefined
      ? fillFromExtracted(extracted)
      : fillFromProduct(withReadBeneath(product, extracted));
  return { state: readStateOf(row, values, now), values };
}

/**
Whether the product read this link's page and found it to be another's.
*/
function isSetAside(row: ReadRow, hit: ProductHit): boolean {
  return (
    hit.notItsOwn.has(urlKey(row.url)) && (row.status === "done" || hit.hasPage)
  );
}

/**
 * A catalogue hit's product, with what its link's read found beneath it:
 * the product's own value wins, a person's edits included, and the read
 * fills only what the product leaves blank, as a read that landed after
 * its deadline left it (design 318).
 */
function withReadBeneath(
  product: ProductFacts,
  extracted: ExtractedProduct,
): ProductFacts {
  return {
    ...product,
    categoryHint: product.categoryHint ?? extracted.categoryHint,
    type: product.type ?? extracted.type,
    layer: product.layer ?? extracted.layer,
    weight: product.weight ?? extracted.weight,
    fabric: product.fabric ?? extracted.fabric,
    windResistant: product.windResistant ?? extracted.windResistant,
    waterResistant: product.waterResistant ?? extracted.waterResistant,
  };
}

/**
 * The products among `ids` that are shown: a hidden product (the Desk's
 * takedown) fills nothing, and its read falls back to what it found.
 */
function activeAmong(ids: readonly string[]) {
  return and(inArray(products.id, ids), eq(products.status, "active"));
}

/**
 * The products the hits name, by id, each with its brand's name and the
 * links that did not read as its own: one read, a row for each such link,
 * or one row for a product with none.
 */
async function productHitsOf(
  db: Db,
  productIds: readonly string[],
): Promise<Map<string, ProductHit>> {
  const ids = [...new Set(productIds)];
  const itsLinkNotOwn = and(
    eq(productLinks.productId, products.id),
    eq(productLinks.readOk, false),
  );
  const rows = await readInChunks(ids, (chunk) =>
    db
      .select({
        product: products,
        brand: brands.name,
        notItsOwn: productLinks.urlKey,
      })
      .from(products)
      .innerJoin(brands, eq(brands.id, products.brandId))
      .leftJoin(productLinks, itsLinkNotOwn)
      .where(activeAmong(chunk)),
  );
  const hits = new Map<string, ProductHit>();
  for (const { product, brand, notItsOwn } of rows) {
    const hit = hits.get(product.id) ?? {
      facts: { ...product, brand },
      notItsOwn: new Set<string>(),
      hasPage: product.extractionStatus === "done",
    };
    // No branch for a product with no such link: `"null"` is no link's key.
    hit.notItsOwn.add(String(notItsOwn));
    hits.set(product.id, hit);
  }
  return hits;
}
