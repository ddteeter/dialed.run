import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  brandDomains,
  domainDenylist,
  rateLimits,
  gaveUp,
  linkLandings,
  linkReads,
  products,
  productCodes,
  productSnapshots,
  productLinks,
} from "../../src/db/schema-core";
import { GLOBAL_SUBJECT } from "../../src/lib/contracts/rate-limits";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  handleEnrichmentBatch,
  handleEnrichmentDlqBatch,
  reextract,
} from "../../src/modules/enrichment/consume";
import {
  createOrGetBrand,
  getProductForDetail,
} from "../../src/modules/products";
import { createOrGetProduct } from "../../src/modules/products/service";
import { addProductLink } from "../../src/modules/products/links";
import {
  DEAD_LETTER_REASON,
  MAX_RAW_ERROR_LENGTH,
} from "../../src/modules/ops/gave-up/gave-up";
import {
  ABANDONED_PER_FIRING,
  listAbandonedEnrichments,
} from "../../src/modules/enrichment/abandon";
import { MAX_OPEN_TAGS } from "../../src/modules/enrichment/html";
import { pageFailureReason } from "../../src/modules/enrichment/bounds";
import { UnreadableAnswerError } from "../../src/modules/enrichment/model/chat-completions";
import {
  type EnrichmentMessage,
  enrichmentMessageSchema,
} from "../../src/modules/enrichment/queue-messages";
import {
  requestEnrichment,
  retryFailedEnrichment,
} from "../../src/modules/enrichment/request";
import {
  MODEL_CALLS_PER_HOUR,
  PAGE_FETCHES_PER_HOUR,
  PROXY_CALLS_PER_DAY,
} from "../../src/modules/enrichment/spend-limit";
import {
  isDeniedLink,
  isDeniedOnLanding,
} from "../../src/modules/safety/rules";
import { denyDomain } from "../../src/modules/safety/rules/denylist";
import { nowSeconds } from "../../src/lib/now";
import { reportException } from "../../src/modules/ops/sentry/sentry";
import { beforeNextWriteBatch } from "../before-write-batch";
import { withFailingCount } from "../failing-count";
import { gaveUpRow } from "../gave-up-rows";
import { batchOf, fakeMessage, type SpiedMessage } from "../queue-fakes";

// What a queue's `send` resolves with; the tests only watch that it was called.
const SENT: QueueSendResponse = {
  metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
};

/**
 * The consumer against a real D1 and a real R2, with only the network
 * faked. Every case is a row state the job can meet, and every assertion is
 * on what the job left behind: the message (acked or retried), the row's
 * status and columns, the snapshot row, and the bytes in the bucket.
 */

/**
 * A shop image the page advertises. No shop image is ever fetched or
 * stored (D-176), so nothing in these tests serves one: a fetch of it is
 * the bug.
 */
const IMAGE_URL = "https://cdn.example.com/products/tee.jpg";

const PAGE_WITH_IMAGE = `<html><head>
<meta property="og:image" content="${IMAGE_URL}">
<meta property="og:title" content="Repeat Merino Tech Tee">
</head><body><p>Built for cold mornings.</p></body></html>`;

/**
 * An ordinary page: JSON-LD names it, and says nothing about fabric.
 *
 * It used to declare `material` and, before that, state the composition in
 * prose. Neither reaches the column any more — the ladder stopped
 * answering the field entirely on 2026-09-14 — so composition in these
 * tests comes from the stub model, exactly as it does in production.
 */
const PAGE = `<html><head>
<script type="application/ld+json">{"@type":"Product","name":"Repeat Merino Tech Tee","brand":{"@type":"Brand","name":"Janji"}}</script>
</head><body><p>Built for cold mornings.</p></body></html>`;

const URL_UNDER_TEST = "https://shop.example.com/products/tee";

/**
What the stub model reports, standing in for the one source of composition.
*/
const COMPOSITION = "47% merino wool, 53% nylon";

function db() {
  return primaryCoreDb();
}

/**
A pending product with a URL — what `requestEnrichment` leaves behind.
*/
async function pendingProduct(
  overrides: Partial<typeof products.$inferInsert> = {},
): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Merino Tech Tee ${newUlid()}`,
    sourceUrl: URL_UNDER_TEST,
    createdBy: newUlid(),
  });
  await client
    .update(products)
    .set({ extractionStatus: "pending", ...overrides })
    .where(eq(products.id, product.id));
  // Known by its page from the start: a page stored at any time in a test
  // was stored after the link was added, as in production.
  await client
    .update(productLinks)
    .set({ firstSeenAt: 1 })
    .where(eq(productLinks.productId, product.id));
  return product.id;
}

/**
 * A second link of the product's, from another shop, first seen after the
 * one under test: `reads` reaches it only when the first will not read.
 */
const OTHER_SHOP = "https://other.example.com/products/tee";

async function withOtherShop(productId: string): Promise<void> {
  const { brandId } = await rowOf(productId);
  await addProductLink(db(), { id: productId, brandId }, OTHER_SHOP);
  await db()
    .update(productLinks)
    .set({ readOk: true, lastReadAt: 1 })
    .where(eq(productLinks.url, OTHER_SHOP));
}

async function linkOf(productId: string, url = URL_UNDER_TEST) {
  const [link] = await db()
    .select()
    .from(productLinks)
    .where(
      and(eq(productLinks.productId, productId), eq(productLinks.url, url)),
    );
  return link;
}

async function rowOf(productId: string) {
  const [row] = await db()
    .select()
    .from(products)
    .where(eq(products.id, productId));
  if (row === undefined) throw new Error("row vanished");
  return row;
}

async function snapshotsOf(productId: string) {
  return db()
    .select()
    .from(productSnapshots)
    .where(eq(productSnapshots.productId, productId));
}

function serving(html: string, status = 200) {
  const impl: typeof fetch = () =>
    Promise.resolve(new Response(html, { status }));
  return vi.fn(impl);
}

/**
A value bound to a statement, which no report or stored error may carry.
*/
const BOUND_VALUE = "https://shop.example.com/tee?token=bound-secret";

/**
 * `error` as text: its message and every cause's below it, as a reporter
 * that follows causes would see them.
 */
function withEveryCause(error: unknown): string {
  const parts: string[] = [];
  let current = error;
  while (current instanceof Error) {
    parts.push(String(current));
    current = current.cause;
  }
  return parts.join(" <- ");
}

/**
A network that is down: the fetch itself rejects, no page refuses.
*/
const networkDown: typeof fetch = () =>
  Promise.reject(new TypeError("network down"));

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

/**
A shop that refuses, and a proxy that answers for it with the tee page.
*/
const refusingWithProxy: typeof fetch = (input) =>
  Promise.resolve(
    urlOf(input).startsWith("https://api.firecrawl.dev/")
      ? Response.json({
          success: true,
          data: { rawHtml: PAGE, metadata: { statusCode: 200 } },
        })
      : new Response("blocked", { status: 403 }),
  );

/**
Serves the page that advertises an image, at any URL.
*/
const servingPageWithImage: typeof fetch = () =>
  Promise.resolve(new Response(PAGE_WITH_IMAGE));

async function statusOf(productId: string): Promise<string> {
  const row = await rowOf(productId);
  return row.extractionStatus;
}

function modelAnswering(verbatim: string) {
  return {
    extract: vi.fn(() => Promise.resolve({ fabricComposition: { verbatim } })),
  };
}

/**
 * A configured worker: a page fetcher and a model.
 *
 * **The model is part of the default now**, because composition has no
 * other source (owner, 2026-09-14). A worker without one is a real state —
 * a dev machine with no key — but it is the exception, and the tests that
 * care about it pass no model explicitly.
 */
function depsWith(fetchImpl: typeof fetch) {
  return {
    db: db(),
    captureException: vi.fn(),
    fetchImpl,
    model: modelAnswering(COMPOSITION),
    isLandingDenied: isDeniedOnLanding,
  };
}

/**
Deps with no model configured, which is the unconfigured-worker case.
*/
function depsWithoutModel(fetchImpl: typeof fetch) {
  return {
    db: db(),
    captureException: vi.fn(),
    fetchImpl,
    isLandingDenied: isDeniedOnLanding,
  };
}

function jobFor(productId: string, id = "m1") {
  return fakeMessage(id, { type: "enrich", productId });
}

/**
A page whose offers say it is out of stock.
*/
const OUT_OF_STOCK_PAGE = `<html><head><script type="application/ld+json">${JSON.stringify(
  {
    "@type": "Product",
    name: "Tee",
    offers: { availability: "https://schema.org/OutOfStock" },
  },
)}</script></head><body>${COMPOSITION}</body></html>`;

/**
 * A domain on a new brand's own list, and that brand: a page there is the
 * brand's (design 364 §3).
 */
async function listedBrand(): Promise<{ brandId: string; domain: string }> {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  return { brandId: brand.id, domain: await listedDomainOf(brand.id) };
}

/**
A new domain put on a brand's own list.
*/
async function listedDomainOf(brandId: string): Promise<string> {
  const domain = `${newUlid().toLowerCase()}.example`;
  await db()
    .insert(brandDomains)
    .values({ domain, brandId, addedBy: "test", createdAt: 1 });
  return domain;
}

/**
 * A pending product whose source is a page on its brand's own site,
 * known by that page from the start as `pendingProduct`'s is.
 */
async function pendingOnBrandSite(): Promise<{
  productId: string;
  domain: string;
}> {
  const client = db();
  const { brandId, domain } = await listedBrand();
  const product = await createOrGetProduct(client, {
    brandId,
    name: "Merino Tee LS",
    sourceUrl: `https://${domain}/products/tee`,
    createdBy: newUlid(),
  });
  await client
    .update(products)
    .set({ extractionStatus: "pending" })
    .where(eq(products.id, product.id));
  await client
    .update(productLinks)
    .set({ firstSeenAt: 1 })
    .where(eq(productLinks.productId, product.id));
  return { productId: product.id, domain };
}

describe("handleEnrichmentBatch: the happy path", () => {
  it("fetches, snapshots, extracts and writes back, then acks", async () => {
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const message = jobFor(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [message]),
      depsWith(fetchImpl),
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("done");
    expect(row.fabricComposition).toBe("47% merino wool, 53% nylon");

    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot).toMatchObject({ url: URL_UNDER_TEST, rung: "llm" });
    const stored = await env.MEDIA.get(snapshot?.r2Key ?? "");
    expect(await stored?.text()).toBe(PAGE);
    // The read is the link's (design 364 §2): it read, and said no stock.
    const link = await linkOf(productId);
    expect(link?.readOk).toBe(true);
    expect(link?.lastReadAt).toBeGreaterThan(0);
    expect(link?.availability).toBeNull();
    // A shop's page names no product (design 364 §3).
    expect(row.name).toMatch(/^Merino Tech Tee /);
  });

  it("names the product as the brand's own page does, and maps its codes as the brand's (design 364 §3)", async () => {
    const { productId } = await pendingOnBrandSite();

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(CODED_PAGE)),
    );

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("done");
    expect(row.name).toBe("Repeat Merino Tech Tee");
    const mapped = await db()
      .select({ kind: productCodes.kind, source: productCodes.source })
      .from(productCodes)
      .where(eq(productCodes.productId, productId))
      .orderBy(productCodes.kind);
    expect(mapped).toEqual([
      { kind: "gtin", source: "brand" },
      { kind: "sku", source: "brand" },
    ]);
  });

  it("keeps what the page's offers said of stock on the link it read", async () => {
    const productId = await pendingProduct();

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(OUT_OF_STOCK_PAGE)),
    );

    const link = await linkOf(productId);
    expect(link?.availability).toBe("out_of_stock");
  });

  it("answers a redelivery from the snapshot it already has, without fetching", async () => {
    // The write-back failed after the page was stored, say. The retry must
    // not buy the page again: one fetch, one snapshot, and still done.
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(fetchImpl),
    );
    await db()
      .update(products)
      .set({ extractionStatus: "pending" })
      .where(eq(products.id, productId));

    const again = jobFor(productId, "m2");
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [again]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(again.ack).toHaveBeenCalledTimes(1);
    expect(await snapshotsOf(productId)).toHaveLength(1);
    expect(await statusOf(productId)).toBe("done");
  });

  it("keeps the page of a delivery that ended inside the ladder, and reads it again (SA-M32)", async () => {
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const first = jobFor(productId);
    await handleEnrichmentBatch(batchOf("dialed-enrichment", [first]), {
      ...depsWith(fetchImpl),
      ladder: () => {
        throw new Error("ended part-way");
      },
    });

    // The row was written before the ladder ran, rung not yet known.
    expect(first.retry).toHaveBeenCalledTimes(1);
    const [kept] = await snapshotsOf(productId);
    expect(kept?.rung).toBe("none");
    expect(await statusOf(productId)).toBe("pending");

    const again = jobFor(productId, "m2");
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [again]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await snapshotsOf(productId)).toHaveLength(1);
    expect(await statusOf(productId)).toBe("done");
  });

  it("refetches when the only snapshot is older than the reuse window", async () => {
    // A stale snapshot is history, not a cache: a product asked for again
    // a day later gets the page as it is now, and keeps both (D-31).
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    await env.MEDIA.put(
      `products/${productId}/snapshot-${String(dayAgo)}.html`,
      PAGE,
    );
    await db()
      .insert(productSnapshots)
      .values({
        id: newUlid(),
        productId,
        url: URL_UNDER_TEST,
        r2Key: `products/${productId}/snapshot-${String(dayAgo)}.html`,
        rung: "text",
        fetchedAt: dayAgo,
      });

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await snapshotsOf(productId)).toHaveLength(2);
  });

  it("refetches when a recent snapshot row points at an object that is gone", async () => {
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const now = Date.now();
    await db()
      .insert(productSnapshots)
      .values({
        id: newUlid(),
        productId,
        url: URL_UNDER_TEST,
        r2Key: `products/${productId}/snapshot-${String(now)}.html`,
        rung: "text",
        fetchedAt: now,
      });

    const message = jobFor(productId);
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [message]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
  });
});

/**
 * A link that 302s to `landing`, which serves the page with an image.
 */
function redirectingTo(landing: string) {
  const impl: typeof fetch = (input) => {
    const url = urlOf(input);
    if (url === URL_UNDER_TEST) {
      return Promise.resolve(
        new Response(undefined, {
          status: 302,
          headers: { location: landing },
        }),
      );
    }
    return Promise.resolve(new Response(PAGE_WITH_IMAGE));
  };
  return vi.fn(impl);
}

describe("handleEnrichmentBatch: where the link landed (R-176)", () => {
  afterEach(async () => {
    await db().delete(linkLandings);
    await db()
      .delete(domainDenylist)
      .where(eq(domainDenylist.domain, "spam.example"));
  });

  it("throws away a read that landed on a denied site, and lets the link go", async () => {
    await denyDomain("spam.example", newUlid(), "spam");
    const productId = await pendingProduct({
      extractionError: "earlier",
      extractionTries: 2,
    });
    const fetchImpl = redirectingTo("https://spam.example/tee");
    const deps = depsWith(fetchImpl);
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(deps.captureException).not.toHaveBeenCalled();
    // The redirect and the landing page: no image was fetched.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(deps.model.extract).not.toHaveBeenCalled();
    expect(await snapshotsOf(productId)).toEqual([]);
    const listed = await env.MEDIA.list({ prefix: `products/${productId}/` });
    expect(listed.objects).toEqual([]);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("none");
    expect(row.sourceUrl).toBeNull();
    expect(row.fabricComposition).toBeNull();
    expect(row.extractionError).toBeNull();
    expect(row.extractionTries).toBeNull();
    // Denied wherever it would show, as a link typed there is.
    expect(await isDeniedLink(URL_UNDER_TEST)).toBe(true);
  });

  it("lets go of that link only, and the product's next link is its source", async () => {
    await denyDomain("spam.example", newUlid(), "spam");
    const productId = await pendingProduct();
    await withOtherShop(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(redirectingTo("https://spam.example/tee")),
    );

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("none");
    expect(row.sourceUrl).toBe(OTHER_SHOP);
    expect(await linkOf(productId)).toBeUndefined();
    expect(await linkOf(productId, OTHER_SHOP)).toBeDefined();
  });

  it("lets the link go when it lands on the shop's home page, asking no model", async () => {
    const productId = await pendingProduct();
    const fetchImpl = redirectingTo("https://shop.example.com/en-us");
    const deps = depsWith(fetchImpl);
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(deps.captureException).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(deps.model.extract).not.toHaveBeenCalled();
    expect(await snapshotsOf(productId)).toEqual([]);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("none");
    expect(row.sourceUrl).toBeNull();
    // A dead link, not a denied one.
    expect(await isDeniedLink(URL_UNDER_TEST)).toBe(false);
  });

  it("records a denied landing on a site's home page as denied", async () => {
    await denyDomain("spam.example", newUlid(), "spam");
    const productId = await pendingProduct();

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(redirectingTo("https://spam.example/")),
    );

    expect(await isDeniedLink(URL_UNDER_TEST)).toBe(true);
  });

  it("asks with the link as typed and the page it ended on", async () => {
    const productId = await pendingProduct();
    const isLandingDenied = vi.fn(() => Promise.resolve(false));
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      {
        ...depsWith(redirectingTo("https://other.example/tee")),
        isLandingDenied,
      },
    );
    expect(isLandingDenied).toHaveBeenCalledWith(
      URL_UNDER_TEST,
      "https://other.example/tee",
    );
  });

  it("reads an allowed landing as before, and remembers where it was", async () => {
    const productId = await pendingProduct();
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(redirectingTo("https://spam.example/tee")),
    );

    const row = await rowOf(productId);
    expect(row).toMatchObject({
      extractionStatus: "done",
      sourceUrl: URL_UNDER_TEST,
    });
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.url).toBe("https://spam.example/tee");

    // Denied later: the link goes too, though its read has been kept.
    expect(await isDeniedLink(URL_UNDER_TEST)).toBe(false);
    await denyDomain("spam.example", newUlid(), "spam");
    expect(await isDeniedLink(URL_UNDER_TEST)).toBe(true);
  });
});

describe("handleEnrichmentBatch: rows that are not work", () => {
  it("acks a job for a product that does not exist, and fetches nothing", async () => {
    const fetchImpl = serving(PAGE);
    const message = jobFor(newUlid());
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [message]),
      depsWith(fetchImpl),
    );
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("acks a job for a product that is not pending — done or never asked", async () => {
    // `done` is a redelivery after success; `none` is a message sent
    // without the row having flipped. Neither is work.
    const fetchImpl = serving(PAGE);
    const send = vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue(SENT);
    for (const extractionStatus of ["done", "none"] as const) {
      const productId = await pendingProduct({ extractionStatus });
      // Its page read, so nothing about it is owed (design 364 §3).
      await db()
        .update(productLinks)
        .set({ lastReadAt: 1, readOk: true })
        .where(eq(productLinks.productId, productId));
      const message = jobFor(productId);
      await handleEnrichmentBatch(
        batchOf("dialed-enrichment", [message]),
        depsWith(fetchImpl),
      );
      expect(message.ack, extractionStatus).toHaveBeenCalledTimes(1);
      expect(await statusOf(productId)).toBe(extractionStatus);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });

  it("reuses a snapshot from inside the window — half an hour is recent", async () => {
    // The window is an hour. A snapshot a rung has read, from thirty
    // minutes ago, is on the reuse side of it, which is what separates an
    // hour from a second.
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const halfHourAgo = Date.now() - 30 * 60 * 1000;
    const r2Key = `products/${productId}/snapshot-${String(halfHourAgo)}.html`;
    await env.MEDIA.put(r2Key, PAGE);
    await db().insert(productSnapshots).values({
      id: newUlid(),
      productId,
      url: URL_UNDER_TEST,
      r2Key,
      rung: "text",
      fetchedAt: halfHourAgo,
    });

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
  });

  it("goes through the proxy when the shop refuses and a key is configured", async () => {
    // The consumer is where `FIRECRAWL_API_KEY` meets the fetch. With it
    // passed, a 403 is not the end: the same URL goes through the proxy
    // and the page comes back from there.
    const productId = await pendingProduct();
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), {
      ...depsWith(vi.fn(refusingWithProxy)),
      proxyApiKey: "fc-test",
    });

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("llm");
  });

  it("fails a pending product that has no URL, rather than retrying forever", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
    const product = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "No link",
      createdBy: newUlid(),
    });
    await client
      .update(products)
      .set({ extractionStatus: "pending" })
      .where(eq(products.id, product.id));
    const message = jobFor(product.id);

    const deps = depsWith(serving(PAGE));
    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(product.id)).toBe("failed");
    // Through the same door as any bad URL: reported, not silently failed.
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "PageFetchError" }),
      { surface: "enrichment-fetch", productId: product.id },
    );
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });

  it("acks and reports a message it cannot parse", async () => {
    const deps = depsWith(serving(PAGE));
    const message = fakeMessage("m9", { type: "enrich" });
    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "invalid enrichment queue message" }),
      { queue: "dialed-enrichment", messageId: "m9" },
    );
  });
});

describe("handleEnrichmentBatch: failures", () => {
  it("fails the row and acks when the page itself refuses", async () => {
    // A 403 with no proxy key is a PageFetchError: terminal, so the row
    // says so and the message is not retried. No snapshot, because there
    // was no page.
    const productId = await pendingProduct();
    const deps = depsWith(serving("blocked", 403));
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("failed");
    expect(await snapshotsOf(productId)).toHaveLength(0);
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "PageFetchError" }),
      { surface: "enrichment-fetch", productId },
    );
  });

  it("marks the link unread, and the product's reads move to one that read", async () => {
    const productId = await pendingProduct();
    await withOtherShop(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving("blocked", 403)),
    );

    const link = await linkOf(productId);
    expect(link?.readOk).toBe(false);
    expect(link?.lastReadAt).toBeGreaterThan(0);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("failed");
    expect(row.sourceUrl).toBe(OTHER_SHOP);
  });

  it("fails the try and acks when the network throws before the page is stored", async () => {
    // Not the page refusing — the fetch itself failing. It is one try on
    // the product, like a refusal, and the hourly sweep's re-drive is the
    // next: the queue does not fetch again.
    const productId = await pendingProduct();
    const deps = depsWith(vi.fn(networkDown));
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
    expect(await rowOf(productId)).toMatchObject({
      extractionStatus: "failed",
      extractionError: "TypeError: network down",
      extractionTries: 1,
    });
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "PageFetchError" }),
      { surface: "enrichment-fetch", productId },
    );
    expect(deps.captureException.mock.calls[0]?.[0]).toHaveProperty(
      "cause.message",
      "network down",
    );
  });

  it("fails the try when the landing check throws, before the page is stored", async () => {
    const productId = await pendingProduct();
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), {
      ...depsWith(serving(PAGE)),
      isLandingDenied: () => Promise.reject(new Error("D1 unavailable")),
    });

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await rowOf(productId)).toMatchObject({
      extractionStatus: "failed",
      extractionError: "Error: D1 unavailable",
    });
    expect(await snapshotsOf(productId)).toEqual([]);
  });

  it("keeps a failed statement's bound values out of the report and the stored error", async () => {
    const productId = await pendingProduct(pastTheDay());
    const deps = {
      ...depsWith(serving(PAGE)),
      isLandingDenied: async () => {
        await db().run(
          sql`select id from products where no_such_column = ${BOUND_VALUE}`,
        );
        return false;
      },
    };

    await consumeWith(productId, deps);

    const reported: unknown = deps.captureException.mock.calls[0]?.[0];
    const logged = vi.spyOn(console, "error").mockImplementation(vi.fn());
    reportException(
      { dsn: undefined, environment: "development" },
      vi.fn(),
      reported,
      { context: { productId }, tags: {} },
    );
    const lines = [...logged.mock.calls];
    logged.mockRestore();
    expect(lines).toHaveLength(1);
    expect(withEveryCause(lines[0]?.[2])).not.toContain(BOUND_VALUE);
    expect(withEveryCause(reported)).not.toContain(BOUND_VALUE);
    expect(withEveryCause(reported)).toContain(
      "failed statement select id from",
    );
    const listed = await gaveUpRow("enrichment", productId);
    expect(listed?.rawError).toContain("failed statement select id from");
    expect(listed?.rawError).not.toContain(BOUND_VALUE);
  });

  it("keeps a failed statement's bound values out of the error parked on the product", async () => {
    const productId = await pendingProduct();
    const deps = {
      ...depsWith(serving(PAGE)),
      isLandingDenied: async () => {
        await db().run(
          sql`select id from products where no_such_column = ${BOUND_VALUE}`,
        );
        return false;
      },
    };

    await consumeWith(productId, deps);

    const row = await rowOf(productId);
    expect(row.extractionError).toContain("failed statement select id from");
    expect(row.extractionError).not.toContain(BOUND_VALUE);
  });

  it("keeps going after one bad message so the rest of the batch is served", async () => {
    const good = await pendingProduct();
    const bad = await pendingProduct();
    await db()
      .update(products)
      .set({ sourceUrl: "https://shop.example.com/products/broken" })
      .where(eq(products.id, bad));
    const messages = [jobFor(bad, "bad"), jobFor(good, "good")];
    // The model fails on the broken page only: an error the queue retries.
    const model = {
      extract: vi.fn(
        (_receipt: unknown, _text: string, hint: { url: string }) =>
          hint.url.includes("broken")
            ? Promise.reject(new Error("upstream"))
            : Promise.resolve({ fabricComposition: { verbatim: COMPOSITION } }),
      ),
    };

    await handleEnrichmentBatch(batchOf("dialed-enrichment", messages), {
      ...depsWith(serving(PAGE)),
      model,
    });

    expect(messages[0]?.retry).toHaveBeenCalledTimes(1);
    expect(messages[1]?.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(good)).toBe("done");
  });
});

describe("handleEnrichmentDlqBatch", () => {
  it("fails a product still pending, reports it, and acks", async () => {
    const productId = await pendingProduct();
    const deps = depsWith(serving(PAGE));
    const message = jobFor(productId);

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [message]),
      deps,
      4,
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("failed");
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "dead-lettered job on dialed-enrichment-dlq",
      }),
      { queue: "dialed-enrichment-dlq", messageId: "m1" },
    );
  });

  it("does not un-succeed a product a late retry finished", async () => {
    const productId = await pendingProduct({ extractionStatus: "done" });
    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(productId)]),
      depsWith(serving(PAGE)),
      4,
    );
    expect(await statusOf(productId)).toBe("done");
  });

  it("reports and acks a message it cannot parse, touching no row", async () => {
    const deps = depsWith(serving(PAGE));
    const message = fakeMessage("m7", "garbage");
    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [message]),
      deps,
      4,
    );
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(deps.captureException).toHaveBeenCalledTimes(1);
  });
});

/**
A pending link read, as a paste leaves it.
*/
async function pendingRead(): Promise<string> {
  const id = newUlid();
  const now = nowSeconds();
  await db()
    .insert(linkReads)
    .values({
      id,
      // The link is unique on link_reads: one read per test.
      url: `${URL_UNDER_TEST}?read=${id}`,
      status: "pending",
      claimedAt: now,
      createdAt: now,
    });
  return id;
}

async function readRowOf(readId: string) {
  const [row] = await db()
    .select()
    .from(linkReads)
    .where(eq(linkReads.id, readId));
  if (row === undefined) throw new Error("read vanished");
  return row;
}

function endsPartWay(): never {
  throw new Error("ended part-way");
}

describe("what a failed delivery reports, by the kind of job", () => {
  it("names the product for an enrich job", async () => {
    const productId = await pendingProduct();
    const message = jobFor(productId);
    const deps = { ...depsWith(serving(PAGE)), ladder: endsPartWay };

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.retry).toHaveBeenCalledTimes(1);
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "ended part-way" }),
      { queue: "dialed-enrichment", messageId: "m1", productId },
    );
  });

  it("names the read for a read-link job, and no product", async () => {
    const readId = await pendingRead();
    const message = fakeMessage("m1", { type: "read-link", readId });
    const deps = { ...depsWith(serving(PAGE)), ladder: endsPartWay };

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.retry).toHaveBeenCalledTimes(1);
    expect(deps.captureException).toHaveBeenCalledTimes(1);
    const context: unknown = deps.captureException.mock.calls[0]?.[1];
    expect(context).toStrictEqual({
      queue: "dialed-enrichment",
      messageId: "m1",
      readId,
    });
  });
});

describe("handleEnrichmentDlqBatch: a read-link job", () => {
  it("fails a pending read, counts its try, and acks", async () => {
    const readId = await pendingRead();
    const message = fakeMessage("m1", { type: "read-link", readId });

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [message]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await readRowOf(readId)).toMatchObject({
      status: "failed",
      tries: 1,
    });
  });
});

describe("reextract", () => {
  it("re-runs the ladder over the stored page without fetching, and re-records the rung", async () => {
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(fetchImpl),
    );
    // A human corrects a column; the re-run must respect it (that is
    // applyExtraction's contract) while still re-reading the page.
    await db()
      .update(products)
      .set({ fabricComposition: "hand-edited" })
      .where(eq(products.id, productId));
    const [before] = await snapshotsOf(productId);
    await db()
      .update(productSnapshots)
      .set({ rung: "none" })
      .where(eq(productSnapshots.id, before?.id ?? ""));

    const report = await reextract(depsWith(fetchImpl), productId);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(report?.kept).toStrictEqual(["fabricComposition"]);
    const edited = await rowOf(productId);
    expect(edited.fabricComposition).toBe("hand-edited");
    const [after] = await snapshotsOf(productId);
    expect(after?.rung).toBe("llm");
  });

  it("re-reads the stored page with the ladder alone when no model is configured", async () => {
    const productId = await pendingProduct();
    await consumeWith(productId, depsWithoutModel(serving(PAGE)));
    const fetchImpl = serving(PAGE);

    await reextract(depsWithoutModel(fetchImpl), productId);

    expect(fetchImpl).not.toHaveBeenCalled();
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).not.toBe("llm");
    expect(await statusOf(productId)).toBe("done");
  });

  it("does nothing for a product that has never been snapshotted", async () => {
    const productId = await pendingProduct();
    const deps = depsWith(serving(PAGE));
    expect(await reextract(deps, productId)).toBeUndefined();
    expect(await statusOf(productId)).toBe("pending");
  });

  it("does nothing when the snapshot's object is gone", async () => {
    const productId = await pendingProduct();
    await db()
      .insert(productSnapshots)
      .values({
        id: newUlid(),
        productId,
        url: URL_UNDER_TEST,
        r2Key: `products/${productId}/snapshot-0.html`,
        rung: "text",
        fetchedAt: 1,
      });
    const deps = depsWith(serving(PAGE));
    expect(await reextract(deps, productId)).toBeUndefined();
  });
});

describe("handleEnrichmentBatch: no shop images (D-176)", () => {
  it("reads a page that advertises an image without fetching or storing it", async () => {
    const productId = await pendingProduct();
    const fetchImpl = vi.fn(servingPageWithImage);
    const deps = depsWith(fetchImpl);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      deps,
    );

    // The page, and only the page: the advertised image is never asked for.
    const fetched = fetchImpl.mock.calls.map((call) => urlOf(call[0]));
    expect(fetched).toStrictEqual([URL_UNDER_TEST]);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("done");
    // The snapshot is the product's only object in the bucket.
    const listed = await env.MEDIA.list({ prefix: `products/${productId}/` });
    expect(listed.objects.map((object) => object.key)).toStrictEqual([
      expect.stringMatching(/\/snapshot-\d+\.html$/u),
    ]);
    expect(deps.captureException).not.toHaveBeenCalled();
  });
});

/**
 * A page a deterministic rung can read the *name* off — Open Graph, which
 * essentially every shop ships — while stating no composition anywhere.
 * That is the shape the model rung exists for, and it is why the rung below
 * stays `og` rather than falling to `none`.
 */
const OPAQUE = `<html><head>
<meta property="og:title" content="Merino Tech Tee Shell">
</head><body><p>Built for cold mornings.</p></body></html>`;

describe("handleEnrichmentBatch: the model rung", () => {
  it("asks the model when the page states no composition, and records `llm`", async () => {
    const productId = await pendingProduct();
    const model = modelAnswering("100% Primeflex");

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      {
        ...depsWith(serving(OPAQUE)),
        model,
      },
    );

    expect(model.extract).toHaveBeenCalledTimes(1);
    const row = await rowOf(productId);
    expect(row.fabricComposition).toBe("100% Primeflex");
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("llm");
  });

  it("leaves the rung alone when the model answers nothing new", async () => {
    // The column says whether re-running would help. A model that filled
    // no blank did not deepen anything, so `llm` would be a lie.
    const productId = await pendingProduct();
    const model = { extract: vi.fn(() => Promise.resolve({})) };

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      {
        ...depsWith(serving(OPAQUE)),
        model,
      },
    );

    expect(model.extract).toHaveBeenCalledTimes(1);
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("og");
  });

  it("runs no model at all when none is configured, and says nothing about it", async () => {
    // Unconfigured means unwired, the same way the proxy fetch is — and
    // *quietly*. Reaching for a model that is not there would be caught and
    // reported, which leaves the same row behind and a Sentry event for
    // every product, so the silence is the assertion.
    const productId = await pendingProduct();
    const deps = depsWithoutModel(serving(OPAQUE));
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("og");
    expect(deps.captureException).not.toHaveBeenCalled();
  });

  it("retries, and keeps the row pending, when the model fails", async () => {
    // The model is the only source of composition now, so swallowing this
    // would write a product without one and mark it `done` — and
    // `requestEnrichment` never claims a `done` row again, so a transient
    // outage would cost that product its composition permanently. The
    // queue's retry is the mechanism (law 3), and `pending` is what the
    // hourly sweep re-drives.
    const productId = await pendingProduct();
    const model = {
      extract: vi.fn(() => Promise.reject(new Error("upstream"))),
    };
    const deps = { ...depsWith(serving(OPAQUE)), model };
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.retry).toHaveBeenCalledTimes(1);
    expect(message.ack).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("pending");
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "upstream" }),
      expect.objectContaining({ productId }),
    );
  });

  it("finishes quietly when no model is configured, rather than retrying forever", async () => {
    // "We do not do model extraction here" is a different state from "the
    // model could not be reached". A dev machine with no key must not churn
    // every product through the retry machinery; the declared rungs'
    // answer stands and the row is done.
    const productId = await pendingProduct();
    const deps = depsWith(serving(OPAQUE));
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
    expect(deps.captureException).not.toHaveBeenCalled();
  });

  it("extracts no composition from prose, now that only the model reads it", async () => {
    // The page states `Fabric: 88% polyester` in a div and declares
    // nothing. The prose search used to answer here and was retired; with
    // no model configured the column stays empty, which is the state the
    // app renders and a person can correct.
    const productId = await pendingProduct();
    const prose = `<html><head><meta property="og:title" content="Rover Tee">
      </head><body><div class="specs"><p>Fabric: 88% polyester, 12% elastane</p></div></body></html>`;

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWithoutModel(serving(prose)),
    );

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("done");
    expect(row.fabricComposition).toBeNull();
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("og");
  });
});

/**
 * A product the sweep has stopped re-driving: created more than a day ago,
 * so nothing but an operator's Retry or a fresh paste will try it again.
 * Read when a test runs, not while the file is collected (#1844).
 */
function pastTheDay(): { createdAt: number } {
  return { createdAt: nowSeconds() - 25 * 60 * 60 };
}

const DAY = 24 * 60 * 60;

/**
A shop that refuses, and a proxy whose fetch the shop refused too.
*/
const refusedThroughProxy: typeof fetch = (input) =>
  Promise.resolve(
    urlOf(input).startsWith("https://api.firecrawl.dev/")
      ? Response.json({
          success: true,
          data: { rawHtml: "blocked", metadata: { statusCode: 403 } },
        })
      : new Response("blocked", { status: 403 }),
  );

describe("the Desk's Gave up (R-119): only what the system stopped retrying", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists a product created exactly a day ago at once: the sweep owes it nothing", async () => {
    // The sweep re-drives a failed product only while it is strictly
    // younger than a day, so at exactly a day nothing will try it again.
    const now = nowSeconds();
    vi.spyOn(Date, "now").mockReturnValue(now * 1000);
    const refused = await pendingProduct({ createdAt: now - DAY });
    const deadLettered = await pendingProduct({ createdAt: now - DAY });

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(refused)]),
      depsWith(serving("blocked", 403)),
    );
    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(deadLettered)]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(await gaveUpRow("enrichment", refused)).toBeDefined();
    expect(await gaveUpRow("enrichment", deadLettered)).toBeDefined();
  });

  it("parks a product one second younger than a day", async () => {
    const now = nowSeconds();
    vi.spyOn(Date, "now").mockReturnValue(now * 1000);
    const refused = await pendingProduct({ createdAt: now - DAY + 1 });
    const deadLettered = await pendingProduct({ createdAt: now - DAY + 1 });

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(refused)]),
      depsWith(serving("blocked", 403)),
    );
    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(deadLettered)]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(await gaveUpRow("enrichment", refused)).toBeUndefined();
    expect(await gaveUpRow("enrichment", deadLettered)).toBeUndefined();
  });

  it("does not list a refusal inside the product's first day, and keeps it for later", async () => {
    const productId = await pendingProduct();

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving("blocked", 403)),
    );

    expect(await statusOf(productId)).toBe("failed");
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
    expect(await rowOf(productId)).toMatchObject({
      extractionError: "Page returned 403",
      extractionTries: 1,
    });
  });

  it("counts each re-driven refusal inside the day, still unlisted", async () => {
    const productId = await pendingProduct();
    const deps = depsWith(serving("blocked", 403));
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      deps,
    );
    await repend(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      deps,
    );

    const row = await rowOf(productId);
    expect(row.extractionTries).toBe(2);
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("lists a refusal past the day at once, with the status in words and the error as detail", async () => {
    const productId = await pendingProduct(pastTheDay());

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving("blocked", 403)),
    );

    expect(await statusOf(productId)).toBe("failed");
    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      reason: "The shop returned 403. It may be blocking us.",
      rawError: "Page returned 403",
      tries: 1,
    });
    await expectNothingParked(productId);
  });

  it("names the 403 when the shop refused the proxy too", async () => {
    const productId = await pendingProduct(pastTheDay());

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      { ...depsWith(refusedThroughProxy), proxyApiKey: "fc-test" },
    );

    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      reason: "The shop returned 403. It may be blocking us.",
      rawError: "Page returned 403 through the proxy",
    });
  });

  it("adds a try each time a listed product is refused again", async () => {
    const productId = await pendingProduct(pastTheDay());
    const deps = depsWith(serving("blocked", 403));
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      deps,
    );
    await repend(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      deps,
    );

    const row = await gaveUpRow("enrichment", productId);
    expect(row?.tries).toBe(2);
  });

  it("takes a product off the list once a later try succeeds", async () => {
    const productId = await pendingProduct(pastTheDay());
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving("blocked", 403)),
    );
    await repend(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(PAGE)),
    );

    expect(await statusOf(productId)).toBe("done");
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("forgets a parked failure once a later try inside the day succeeds", async () => {
    const productId = await pendingProduct();
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving("blocked", 403)),
    );
    await repend(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(PAGE)),
    );

    expect(await statusOf(productId)).toBe("done");
    await expectNothingParked(productId);
  });

  it("parks a dead letter inside the day: failed, its tries counted, no error, not listed", async () => {
    const productId = await pendingProduct({
      extractionError: "Page returned 404",
      extractionTries: 2,
    });

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(productId)]),
      depsWith(serving(PAGE)),
      4,
    );

    const row = await rowOf(productId);
    expect(row).toMatchObject({
      extractionStatus: "failed",
      extractionTries: 6,
    });
    expect(row.extractionError).toBeNull();
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("lists a dead letter past the day with the queue's tries, in the batch that fails it", async () => {
    const productId = await pendingProduct(pastTheDay());

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(productId)]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(await statusOf(productId)).toBe("failed");
    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      reason: DEAD_LETTER_REASON,
      tries: 4,
    });
  });

  it("acks a dead letter for a product that is gone, writing nothing", async () => {
    const productId = newUlid();
    const message = jobFor(productId);

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [message]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("does not list a product a late retry finished", async () => {
    const productId = await pendingProduct({
      ...pastTheDay(),
      extractionStatus: "done",
    });

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(productId)]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
    const row = await rowOf(productId);
    expect(row.extractionTries).toBeNull();
  });

  it("leaves a product another message finished during the fetch done, past the day, and lists nothing", async () => {
    const productId = await pendingProduct(pastTheDay());

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(refusingOnceFinished(productId)),
    );

    expect(await statusOf(productId)).toBe("done");
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("leaves a product another message finished during the fetch done, inside the day, and parks nothing", async () => {
    const productId = await pendingProduct();

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(refusingOnceFinished(productId)),
    );

    expect(await statusOf(productId)).toBe("done");
    await expectNothingParked(productId);
  });

  it("does not list a dead letter for a product another message finished after the read", async () => {
    const productId = await pendingProduct(pastTheDay());
    const gap = beforeNextWriteBatch(() => finish(productId));

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [jobFor(productId)]),
      depsWith(serving(PAGE)),
      4,
    );

    expect(gap.fired()).toBe(true);
    expect(await statusOf(productId)).toBe("done");
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });
});

/**
Another message for the product finishing it: what a late retry leaves.
*/
async function finish(productId: string): Promise<void> {
  await db()
    .update(products)
    .set({ extractionStatus: "done" })
    .where(eq(products.id, productId));
}

/**
 * A shop that refuses, answered only after another message for the
 * product finished it: the gap between the consumer's read and its
 * failure's writes.
 */
function refusingOnceFinished(productId: string): typeof fetch {
  return vi.fn(async () => {
    await finish(productId);
    return new Response("blocked", { status: 403 });
  });
}

/**
A product failed inside its day with a failure parked, now `age` old.
*/
async function parked(
  age: number,
  facts: { extractionError?: string; extractionTries: number },
): Promise<string> {
  return pendingProduct({
    extractionStatus: "failed",
    createdAt: nowSeconds() - age,
    ...facts,
  });
}

/**
That a product holds no failure waiting to be listed.
*/
async function expectNothingParked(productId: string): Promise<void> {
  const row = await rowOf(productId);
  expect(row.extractionError).toBeNull();
  expect(row.extractionTries).toBeNull();
}

describe("listAbandonedEnrichments: the hour the day runs out", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not list a product a late retry finished after the sweep read it", async () => {
    const productId = await parked(DAY + 60, { extractionTries: 4 });
    const gap = beforeNextWriteBatch(() => finish(productId));

    await listAbandonedEnrichments(db());

    expect(gap.fired()).toBe(true);
    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
    const row = await rowOf(productId);
    expect(row.extractionTries).toBe(4);
  });

  it("lists a parked refusal once the day is past, in words, and clears what it kept", async () => {
    const productId = await parked(DAY + 60, {
      extractionError: "Page returned 403 through the proxy",
      extractionTries: 7,
    });

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      reason: "The shop returned 403. It may be blocking us.",
      rawError: "Page returned 403 through the proxy",
      tries: 7,
    });
    expect(await statusOf(productId)).toBe("failed");
    await expectNothingParked(productId);
  });

  it("lists a parked dead letter with the dead letter's reason and no detail", async () => {
    const productId = await parked(DAY + 60, { extractionTries: 4 });

    await listAbandonedEnrichments(db());

    const row = await gaveUpRow("enrichment", productId);
    expect(row).toMatchObject({ reason: DEAD_LETTER_REASON, tries: 4 });
    expect(row?.rawError).toBeNull();
  });

  it("lists nothing while the sweep still owns the product", async () => {
    const productId = await parked(DAY - 60, {
      extractionError: "Page returned 404",
      extractionTries: 3,
    });

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
    const row = await rowOf(productId);
    expect(row.extractionTries).toBe(3);
  });

  it("lists a product once: a dropped row does not come back the next hour", async () => {
    const productId = await parked(DAY + 60, {
      extractionError: "Page returned 404",
      extractionTries: 3,
    });
    await listAbandonedEnrichments(db());
    await db().delete(gaveUp).where(eq(gaveUp.subjectId, productId));

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("lists only a product still failed", async () => {
    const productId = await pendingProduct({
      createdAt: nowSeconds() - DAY - 60,
      extractionTries: 3,
    });

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", productId)).toBeUndefined();
  });

  it("dates the row when it was listed", async () => {
    const productId = await parked(DAY + 60, {
      extractionError: "Page returned 404",
      extractionTries: 1,
    });
    const at = nowSeconds() + 5;

    await listAbandonedEnrichments(db(), at);

    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      firstFailedAt: at,
      lastFailedAt: at,
    });
  });
});

describe("pageFailureReason", () => {
  it.each([
    ["Page returned 403", "The shop returned 403. It may be blocking us."],
    ["Page returned 401", "The shop returned 401. It may be blocking us."],
    ["Page returned 404", "The shop returned 404."],
    [
      "Page returned 403 through the proxy",
      "The shop returned 403. It may be blocking us.",
    ],
    ["Page returned 404 through the proxy", "The shop returned 404."],
    ["Page returned 403 through", "The shop's page couldn't be read."],
    [
      "Page returned 403 through the proxy!",
      "The shop's page couldn't be read.",
    ],
    ["Page returned 4035", "The shop's page couldn't be read."],
    ["A Page returned 403", "The shop's page couldn't be read."],
    ["Proxy returned 502", "The shop's page couldn't be read."],
    ["Page had no body", "The shop's page couldn't be read."],
  ])("says %j as %j", (message, reason) => {
    expect(pageFailureReason(message)).toBe(reason);
  });
});

/**
What the hourly sweep does to a failed product before it re-sends it.
*/
async function repend(productId: string): Promise<void> {
  await primaryCoreDb()
    .update(products)
    .set({ extractionStatus: "pending" })
    .where(eq(products.id, productId));
}

type GlobalSpend = "page-fetch" | "proxy-call" | "model-call";

async function spentAlready(kind: GlobalSpend, count: number) {
  await db()
    .insert(rateLimits)
    .values({
      kind,
      subject: GLOBAL_SUBJECT,
      windowStartedAt: nowSeconds(),
      count,
    })
    .onConflictDoUpdate({
      target: [rateLimits.kind, rateLimits.subject],
      set: { windowStartedAt: nowSeconds(), count },
    });
}

async function limitCountOf(kind: GlobalSpend): Promise<number | undefined> {
  const [row] = await db()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(
      and(eq(rateLimits.kind, kind), eq(rateLimits.subject, GLOBAL_SUBJECT)),
    );
  return row?.count;
}

describe("handleEnrichmentBatch: the spend ceilings", () => {
  // The other cases here count their fetches too, and D1 keeps them.
  beforeEach(async () => {
    await db().delete(rateLimits);
  });
  afterEach(async () => {
    await db().delete(rateLimits);
  });

  it("spends no page fetch on a page stored inside the reuse window", async () => {
    const productId = await pendingProduct();
    const fetchedAt = Date.now() - 60 * 1000;
    const r2Key = `products/${productId}/snapshot-${String(fetchedAt)}.html`;
    await env.MEDIA.put(r2Key, PAGE);
    await db().insert(productSnapshots).values({
      id: newUlid(),
      productId,
      url: URL_UNDER_TEST,
      r2Key,
      rung: "text",
      fetchedAt,
    });
    const fetchImpl = serving(PAGE);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(fetchImpl),
    );

    expect(await statusOf(productId)).toBe("done");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await limitCountOf("page-fetch")).toBeUndefined();
    expect(await limitCountOf("model-call")).toBe(1);
  });

  it("counts each page fetch against the hour", async () => {
    const productId = await pendingProduct();
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(PAGE)),
    );
    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("page-fetch")).toBe(1);
  });

  it("fetches nothing once the hour's fetches are spent, and leaves the row pending for the sweep", async () => {
    await spentAlready("page-fetch", PAGE_FETCHES_PER_HOUR);
    const productId = await pendingProduct();
    const fetchImpl = serving(PAGE);
    const message = jobFor(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [message]),
      depsWith(fetchImpl),
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(message.ack).toHaveBeenCalledTimes(1);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("pending");
    expect(row.extractionTries).toBeNull();
    expect(await snapshotsOf(productId)).toEqual([]);
  });

  it("leaves a deferred row's earlier failure as it was, for the sweep's next try", async () => {
    await spentAlready("page-fetch", PAGE_FETCHES_PER_HOUR);
    const productId = await pendingProduct({
      extractionError: "Page returned 403",
      extractionTries: 2,
    });

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(PAGE)),
    );

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("pending");
    expect(row.extractionError).toBe("Page returned 403");
    expect(row.extractionTries).toBe(2);
  });

  it("fetches the last one the hour allows", async () => {
    await spentAlready("page-fetch", PAGE_FETCHES_PER_HOUR - 1);
    const productId = await pendingProduct();
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      depsWith(serving(PAGE)),
    );
    expect(await statusOf(productId)).toBe("done");
  });

  it("counts a proxy call against the day", async () => {
    const productId = await pendingProduct();
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      { ...depsWith(vi.fn(refusingWithProxy)), proxyApiKey: "fc-test" },
    );
    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("proxy-call")).toBe(1);
  });

  it("calls no proxy once the day's calls are spent: the refusal is a failed fetch", async () => {
    await spentAlready("proxy-call", PROXY_CALLS_PER_DAY);
    const productId = await pendingProduct();
    const fetchImpl = vi.fn(refusingWithProxy);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [jobFor(productId)]),
      { ...depsWith(fetchImpl), proxyApiKey: "fc-test" },
    );

    expect(
      fetchImpl.mock.calls.some(([input]) =>
        urlOf(input).startsWith("https://api.firecrawl.dev/"),
      ),
    ).toBe(false);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("failed");
    expect(row.extractionError).toBe("Page returned 403");
  });
});

/**
A page whose refresh names a host of 2,000 letters and no dot, which the
fetch refuses with the host in its message.
*/
const LONG_HOST = "a".repeat(2000);
const REFRESH_TO_LONG_HOST = `<meta http-equiv="refresh" content="0;url=https://${LONG_HOST}/">`;
const LONG_HOST_FAILURE = `Refusing a private or local host: ${LONG_HOST}`;

/**
One enrichment message for the product, through the consumer.
*/
async function consumeOne(
  productId: string,
  fetchImpl: typeof fetch,
): Promise<SpiedMessage> {
  const message = jobFor(productId);
  await handleEnrichmentBatch(
    batchOf("dialed-enrichment", [message]),
    depsWith(fetchImpl),
  );
  return message;
}

describe("a failure's message is kept short wherever it is stored", () => {
  it("parks no more than MAX_RAW_ERROR_LENGTH of it inside the product's day", async () => {
    const productId = await pendingProduct();

    await consumeOne(productId, serving(REFRESH_TO_LONG_HOST));

    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("failed");
    expect(row.extractionError).toBe(
      LONG_HOST_FAILURE.slice(0, MAX_RAW_ERROR_LENGTH),
    );
  });

  it("lists no more than MAX_RAW_ERROR_LENGTH of it past the day", async () => {
    const productId = await pendingProduct(pastTheDay());

    await consumeOne(productId, serving(REFRESH_TO_LONG_HOST));

    const row = await gaveUpRow("enrichment", productId);
    expect(row?.rawError).toBe(
      LONG_HOST_FAILURE.slice(0, MAX_RAW_ERROR_LENGTH),
    );
  });
});

describe("a page with more tags open than the cap", () => {
  it("fails the product and acks the message", async () => {
    const productId = await pendingProduct();

    const message = await consumeOne(
      productId,
      serving("<b>".repeat(MAX_OPEN_TAGS + 2)),
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
    expect(await rowOf(productId)).toMatchObject({
      extractionStatus: "failed",
      extractionError: `Page nests more than ${String(MAX_OPEN_TAGS)} tags`,
    });
  });
});

describe("listAbandonedEnrichments: one firing's share", () => {
  it("lists the oldest ABANDONED_PER_FIRING and leaves the rest for the next firing", async () => {
    const oldest = await parked(DAY + 600, { extractionTries: 6 });
    for (let index = 1; index < ABANDONED_PER_FIRING; index += 1) {
      await parked(DAY + 60, { extractionTries: 6 });
    }
    const newest = await parked(DAY + 30, { extractionTries: 6 });

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", oldest)).toBeDefined();
    expect(await gaveUpRow("enrichment", newest)).toBeUndefined();
    const waiting = await rowOf(newest);
    expect(waiting.extractionTries).toBe(6);

    await listAbandonedEnrichments(db());

    expect(await gaveUpRow("enrichment", newest)).toBeDefined();
  });
});

/**
Whether any of a fetch's calls went to the proxy.
*/
function hasCalledTheProxy(fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>) {
  return fetchImpl.mock.calls.some(([input]) =>
    urlOf(input).startsWith("https://api.firecrawl.dev/"),
  );
}

describe("handleEnrichmentBatch: one proxy call a product a day", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("goes direct only on a product's second try that day, and spends nothing shared", async () => {
    const productId = await pendingProduct();
    const deps = { ...depsWith(vi.fn(refusedThroughProxy)), proxyApiKey: "k" };
    await consumeWith(productId, deps);
    await repend(productId);
    const again = vi.fn(refusedThroughProxy);

    await consumeWith(productId, { ...deps, fetchImpl: again });

    expect(hasCalledTheProxy(again)).toBe(false);
    expect(await limitCountOf("proxy-call")).toBe(1);
    const row = await rowOf(productId);
    expect(row.extractionError).toBe("Page returned 403");
  });

  it("leaves another product its proxy call after one product's six tries", async () => {
    const refused = await pendingProduct();
    const deps = { ...depsWith(vi.fn(refusedThroughProxy)), proxyApiKey: "k" };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await consumeWith(refused, deps);
      await repend(refused);
    }
    const honest = await pendingProduct();
    const fetchImpl = vi.fn(refusingWithProxy);

    await consumeWith(honest, { ...deps, fetchImpl });

    expect(hasCalledTheProxy(fetchImpl)).toBe(true);
    expect(await statusOf(honest)).toBe("done");
    expect(await limitCountOf("proxy-call")).toBe(2);
  });
});

/**
One enrichment message for the product, through the consumer with `deps`.
*/
async function consumeWith(
  productId: string,
  deps: Parameters<typeof handleEnrichmentBatch>[1],
): Promise<void> {
  await handleEnrichmentBatch(
    batchOf("dialed-enrichment", [jobFor(productId)]),
    deps,
  );
}

describe("handleEnrichmentBatch: the hour's model calls", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("counts the model call of a fresh fetch", async () => {
    const productId = await pendingProduct();

    await consumeWith(productId, depsWith(serving(PAGE)));

    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("model-call")).toBe(1);
  });

  it("stores the page but asks no model once the hour's calls are spent, and leaves the row pending", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const productId = await pendingProduct({
      extractionError: "Page returned 403",
      extractionTries: 2,
    });
    const deps = depsWith(serving(PAGE));
    const job = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [job]), deps);

    expect(deps.model.extract).not.toHaveBeenCalled();
    // Deferred to the sweep, not retried as a failure.
    expect(job.ack).toHaveBeenCalledTimes(1);
    expect(job.retry).not.toHaveBeenCalled();
    expect(deps.captureException).not.toHaveBeenCalled();
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("pending");
    expect(row.extractionError).toBe("Page returned 403");
    expect(row.extractionTries).toBe(2);
    expect(await snapshotsOf(productId)).toHaveLength(1);
  });

  it("reads the stored page again on the next try, counting a model call and no fetch", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const productId = await pendingProduct();
    await consumeWith(productId, depsWith(serving(PAGE)));
    await db().delete(rateLimits);
    const fetchImpl = serving(PAGE);

    await consumeWith(productId, depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("model-call")).toBe(1);
  });

  it("defers a stored page's re-read too once the hour's calls are spent", async () => {
    const productId = await pendingProduct();
    await consumeWith(productId, depsWith(serving(PAGE)));
    await repend(productId);
    await db()
      .update(products)
      .set({ extractionError: "Page returned 403", extractionTries: 2 })
      .where(eq(products.id, productId));
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const deps = depsWith(serving(PAGE));
    const job = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [job]), deps);

    expect(deps.model.extract).not.toHaveBeenCalled();
    expect(job.ack).toHaveBeenCalledTimes(1);
    expect(job.retry).not.toHaveBeenCalled();
    expect(deps.captureException).not.toHaveBeenCalled();
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("pending");
    expect(row.extractionError).toBe("Page returned 403");
    expect(row.extractionTries).toBe(2);
  });

  it("asks the model for the last call the hour allows", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR - 1);
    const productId = await pendingProduct();

    await consumeWith(productId, depsWith(serving(PAGE)));

    expect(await statusOf(productId)).toBe("done");
  });

  it("counts nothing with no model configured", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const productId = await pendingProduct();

    await consumeWith(productId, depsWithoutModel(serving(PAGE)));

    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("model-call")).toBe(MODEL_CALLS_PER_HOUR);
  });

  it("lets the Desk's re-run ask the model whatever the hour's count", async () => {
    const productId = await pendingProduct();
    await consumeWith(productId, depsWith(serving(PAGE)));
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const deps = depsWith(serving(PAGE));

    await reextract(deps, productId);

    expect(deps.model.extract).toHaveBeenCalledTimes(1);
    // Paid with the operator's own press.
    expect(deps.model.extract).toHaveBeenCalledWith(
      expect.objectContaining({ reason: "operator" }),
      expect.any(String),
      expect.anything(),
    );
    expect(await limitCountOf("model-call")).toBe(MODEL_CALLS_PER_HOUR);
  });
});

/**
 * A snapshot of `html` (the tee page unless named) in R2 and its row,
 * fetched `ageMs` ago and recorded with `rung`.
 */
async function storedPage(
  productId: string,
  ageMs: number,
  rung: "none" | "text",
  html = PAGE,
): Promise<void> {
  await storedPageAt(productId, Date.now() - ageMs, rung, html);
}

/**
 * A snapshot of `html` in R2 and its row, fetched at `fetchedAt` (epoch
 * ms) from `url` and recorded with `rung`.
 */
async function storedPageAt(
  productId: string,
  fetchedAt: number,
  rung: "none" | "text",
  html = PAGE,
  url = URL_UNDER_TEST,
): Promise<void> {
  const r2Key = `products/${productId}/snapshot-${String(fetchedAt)}.html`;
  await env.MEDIA.put(r2Key, html);
  await db().insert(productSnapshots).values({
    id: newUlid(),
    productId,
    url,
    r2Key,
    rung,
    fetchedAt,
  });
}

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

describe("handleEnrichmentBatch: a stored page no rung has read", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("reads it however long ago it was stored, and fetches nothing", async () => {
    const productId = await pendingProduct();
    await storedPage(productId, TWO_HOURS_MS, "none");
    const fetchImpl = serving(PAGE);

    await consumeWith(productId, depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
    expect(await limitCountOf("page-fetch")).toBeUndefined();
    const [snapshot] = await snapshotsOf(productId);
    expect(snapshot?.rung).toBe("llm");
  });

  it("reads the page a deferral kept on a later try past the reuse window, with no proxy call", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const productId = await pendingProduct();
    const deps = { ...depsWith(vi.fn(refusingWithProxy)), proxyApiKey: "k" };
    await consumeWith(productId, deps);
    await db()
      .update(productSnapshots)
      .set({ fetchedAt: Date.now() - TWO_HOURS_MS })
      .where(eq(productSnapshots.productId, productId));
    await db().delete(rateLimits);
    const fetchImpl = vi.fn(refusingWithProxy);

    await consumeWith(productId, { ...deps, fetchImpl });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
    expect(await snapshotsOf(productId)).toHaveLength(1);
  });
});

/**
 * A product failed past its first day, which a paste or the Desk's Retry
 * may claim, with a page no rung has read stored two hours ago.
 */
async function failedWithUnreadPage(): Promise<string> {
  const productId = await pendingProduct({
    ...pastTheDay(),
    extractionStatus: "failed",
  });
  await storedPage(productId, TWO_HOURS_MS, "none");
  return productId;
}

/**
A queue that keeps what it is sent, so a person's ask can be consumed.
*/
function keepingQueue() {
  const sent: EnrichmentMessage[] = [];
  const queue = {
    send: (message: EnrichmentMessage) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
  return { sent, asking: { queue, captureException: vi.fn() } };
}

/**
Every job `sent` delivered once to the consumer.
*/
async function consumeSent(
  sent: readonly EnrichmentMessage[],
  deps: Parameters<typeof handleEnrichmentBatch>[1],
): Promise<void> {
  const messages = sent.map((job, index) =>
    fakeMessage(`asked-${String(index)}`, job),
  );
  await handleEnrichmentBatch(batchOf("dialed-enrichment", messages), deps);
}

const CORRECTED_LINK = "https://shop.example.com/products/tee-corrected";

describe("handleEnrichmentBatch: a person's ask fetches a fresh page", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("fetches for a paste past the product's day, over a page no rung has read", async () => {
    const productId = await failedWithUnreadPage();
    const { sent, asking } = keepingQueue();
    const fetchImpl = serving(PAGE);

    expect(await requestEnrichment(db(), productId, asking)).toBe("queued");
    await consumeSent(sent, depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
    expect(await snapshotsOf(productId)).toHaveLength(2);
  });

  it("fetches for the Desk's Retry, over a page no rung has read", async () => {
    const productId = await failedWithUnreadPage();
    const { sent, asking } = keepingQueue();
    const fetchImpl = serving(PAGE);

    expect(await retryFailedEnrichment(db(), productId, asking)).toBe("queued");
    await consumeSent(sent, depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
  });

  it("fetches the corrected link, not the page stored from the old one", async () => {
    const productId = await failedWithUnreadPage();
    // What a link correction's Apply writes: the product's source.
    await db()
      .update(products)
      .set({ sourceUrl: CORRECTED_LINK })
      .where(eq(products.id, productId));
    const { sent, asking } = keepingQueue();
    const fetchImpl = serving(PAGE);

    await requestEnrichment(db(), productId, asking);
    await consumeSent(sent, depsWith(fetchImpl));

    expect(fetchImpl.mock.calls.map(([input]) => urlOf(input))).toEqual([
      CORRECTED_LINK,
    ]);
  });

  it("fetches for the Desk's Retry over a page read inside the hour", async () => {
    const productId = await pendingProduct({
      ...pastTheDay(),
      extractionStatus: "failed",
    });
    await storedPage(productId, 1000, "text");
    const { sent, asking } = keepingQueue();
    const fetchImpl = serving(PAGE);

    await retryFailedEnrichment(db(), productId, asking);
    await consumeSent(sent, depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reads the page its own earlier delivery stored, and fetches once", async () => {
    await spentAlready("model-call", MODEL_CALLS_PER_HOUR);
    const productId = await failedWithUnreadPage();
    const { sent, asking } = keepingQueue();
    const fetchImpl = serving(PAGE);
    await requestEnrichment(db(), productId, asking);
    await consumeSent(sent, depsWith(fetchImpl));
    expect(await statusOf(productId)).toBe("pending");
    await db().delete(rateLimits);

    await consumeSent(sent, depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("done");
    const snapshots = await snapshotsOf(productId);
    expect(snapshots.map(({ rung }) => rung)).toHaveLength(2);
    expect(snapshots.map(({ rung }) => rung)).toEqual(
      expect.arrayContaining(["llm", "none"]),
    );
  });

  it("reads no page stored before the brand's link it now reads was added (design 364 §3)", async () => {
    const productId = await pendingProduct();
    // The retailer's page, read twenty minutes ago and still reusable…
    await storedPage(productId, 20 * 60 * 1000, "text");
    // …then a save added the brand's page, which the product now reads.
    const brandPage = "https://brand.example.com/products/tee";
    await db()
      .update(products)
      .set({ sourceUrl: brandPage })
      .where(eq(products.id, productId));
    await db()
      .insert(productLinks)
      .values({
        id: newUlid(),
        productId,
        url: brandPage,
        urlKey: "brand.example.com/products/tee",
        domain: "brand.example.com",
        firstSeenAt: nowSeconds() - 60,
      });
    const fetchImpl = serving(PAGE);

    // The sweep's send: no askedAt.
    await consumeSent([{ type: "enrich", productId }], depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const brandLink = await linkOf(productId, brandPage);
    expect(brandLink?.readOk).toBe(true);
  });

  it("still reads a page no rung has read when the sweep sends the job", async () => {
    const productId = await failedWithUnreadPage();
    await repend(productId);
    const fetchImpl = serving(PAGE);

    await consumeSent([{ type: "enrich", productId }], depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
  });
});

/**
A model whose every answer is unreadable.
*/
function modelUnreadable() {
  return {
    extract: vi.fn(() =>
      Promise.reject(
        new UnreadableAnswerError("Model output did not match the contract"),
      ),
    ),
  };
}

describe("handleEnrichmentBatch: a model answer that is not an object", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("fails the try with one model call, acks, and keeps the page for the next", async () => {
    const productId = await pendingProduct();
    const deps = { ...depsWith(serving(OPAQUE)), model: modelUnreadable() };
    const message = jobFor(productId);

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
    expect(await limitCountOf("model-call")).toBe(1);
    expect(await rowOf(productId)).toMatchObject({
      extractionStatus: "failed",
      extractionError: "Model output did not match the contract",
      extractionTries: 1,
    });
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ name: "UnreadableAnswerError" }),
      { surface: "enrichment-fetch", productId },
    );
    const [kept] = await snapshotsOf(productId);
    expect(kept?.rung).toBe("none"); // The page came, so the link read; a model that could not answer says
    // nothing of it.
    const link = await linkOf(productId);
    expect(link?.readOk).toBeNull();
  });

  it("lists it past the product's day with the page's reason and the answer's error", async () => {
    const productId = await pendingProduct(pastTheDay());

    await consumeWith(productId, {
      ...depsWith(serving(OPAQUE)),
      model: modelUnreadable(),
    });

    expect(await gaveUpRow("enrichment", productId)).toMatchObject({
      reason: "The shop's page couldn't be read.",
      rawError: "Model output did not match the contract",
    });
  });
});

describe("handleEnrichmentBatch: a proxy call the day's count refuses", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("leaves the product its call for when the day's count has room again", async () => {
    await spentAlready("proxy-call", PROXY_CALLS_PER_DAY);
    const productId = await pendingProduct();
    const deps = { ...depsWith(vi.fn(refusingWithProxy)), proxyApiKey: "k" };
    await consumeWith(productId, deps);
    expect(await statusOf(productId)).toBe("failed");
    await db().delete(rateLimits).where(eq(rateLimits.kind, "proxy-call"));
    await repend(productId);
    const fetchImpl = vi.fn(refusingWithProxy);

    await consumeWith(productId, { ...deps, fetchImpl });

    expect(hasCalledTheProxy(fetchImpl)).toBe(true);
    expect(await statusOf(productId)).toBe("done");
  });

  it("keeps the product's count when the product has had its call", async () => {
    const productId = await pendingProduct();
    const deps = { ...depsWith(vi.fn(refusedThroughProxy)), proxyApiKey: "k" };
    await consumeWith(productId, deps);
    await spentAlready("proxy-call", PROXY_CALLS_PER_DAY);
    await repend(productId);
    await consumeWith(productId, deps);
    await db().delete(rateLimits).where(eq(rateLimits.kind, "proxy-call"));
    await repend(productId);
    const fetchImpl = vi.fn(refusingWithProxy);

    await consumeWith(productId, { ...deps, fetchImpl });

    expect(hasCalledTheProxy(fetchImpl)).toBe(false);
  });
});

describe("handleEnrichmentBatch: a proxy count the database fails (#1883)", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("sends the job back to the queue, with the product pending and its link untouched, and the retry gets the page", async () => {
    const productId = await pendingProduct();
    const product = await rowOf(productId);
    const link = await linkOf(productId);
    const message = jobFor(productId);
    const fetchImpl = vi.fn(refusingWithProxy);
    const deps = { ...depsWith(fetchImpl), proxyApiKey: "k" };

    await withFailingCount("proxy-call", () =>
      handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps),
    );

    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expect(await rowOf(productId)).toStrictEqual(product);
    expect(await linkOf(productId)).toStrictEqual(link);
    expect(hasCalledTheProxy(fetchImpl)).toBe(false);

    await consumeWith(productId, deps);

    expect(hasCalledTheProxy(fetchImpl)).toBe(true);
    expect(await statusOf(productId)).toBe("done");
  });
});

describe("handleEnrichmentBatch: a holding page served with a 200 (#1896)", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("fails the product and keeps no page of it, so the sweep tries again", async () => {
    const productId = await pendingProduct();

    await consumeWith(
      productId,
      depsWith(serving("<p>System maintenance is in progress.</p>")),
    );

    expect(await rowOf(productId)).toMatchObject({
      extractionStatus: "failed",
      extractionError: "Page was a holding page",
      extractionTries: 1,
    });
    expect(await snapshotsOf(productId)).toStrictEqual([]);
  });

  it("counts its proxy call against the day, one a product", async () => {
    const holding = "<p>System maintenance is in progress.</p>";
    const holdingEverywhere: typeof fetch = (input) =>
      Promise.resolve(
        urlOf(input).startsWith("https://api.firecrawl.dev/")
          ? Response.json({
              success: true,
              data: { rawHtml: holding, metadata: { statusCode: 200 } },
            })
          : new Response(holding),
      );
    const productId = await pendingProduct();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await consumeWith(productId, {
        ...depsWith(vi.fn(holdingEverywhere)),
        proxyApiKey: "k",
      });
      await repend(productId);
    }
    expect(await limitCountOf("proxy-call")).toBe(1);
  });
});

describe("reextract over a stored page the ladder refuses", () => {
  it("answers that there is no page to read, and leaves the product as it was", async () => {
    const productId = await pendingProduct();
    await storedPage(productId, 0, "text", "<b>".repeat(MAX_OPEN_TAGS + 2));

    const deps = depsWith(serving(PAGE));

    expect(await reextract(deps, productId)).toBeUndefined();
    expect(await statusOf(productId)).toBe("pending");
  });

  it("lets any other failure through", async () => {
    const productId = await pendingProduct();
    await storedPage(productId, 0, "text");
    const model = {
      extract: vi.fn(() => Promise.reject(new Error("upstream"))),
    };

    const deps = { ...depsWith(serving(PAGE)), model };

    await expect(reextract(deps, productId)).rejects.toThrow(
      new Error("upstream"),
    );
  });
});

/**
 * A page that carries a GTIN and a style number: a valid EAN-13, which the
 * ladder keeps as 14 digits, and a SKU, which it keeps in upper case.
 */
const CODED_PAGE = `<html><head>
<script type="application/ld+json">{"@type":"Product","name":"Repeat Merino Tech Tee","gtin13":"4006381333931","sku":"rmt-01"}</script>
</head><body><p>Built for cold mornings.</p></body></html>`;

const CODED_GTIN = "04006381333931";

async function codesOf(productId: string) {
  const rows = await db()
    .select()
    .from(productCodes)
    .where(eq(productCodes.productId, productId));
  return rows.map(({ kind, code }) => ({ kind, code })).toSorted(byKind);
}

function byKind(a: { kind: string }, b: { kind: string }): number {
  return a.kind.localeCompare(b.kind);
}

describe("handleEnrichmentBatch: the page's codes (design 364 §4)", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("maps a GTIN from a retailer's page, and not its SKU", async () => {
    const productId = await pendingProduct();

    await consumeWith(productId, depsWith(serving(CODED_PAGE)));

    expect(await codesOf(productId)).toEqual([
      { kind: "gtin", code: CODED_GTIN },
    ]);
  });

  it("maps the SKU too from a page on the brand's own list", async () => {
    const { productId } = await pendingOnBrandSite();

    await consumeWith(productId, depsWith(serving(CODED_PAGE)));

    expect(await codesOf(productId)).toEqual([
      { kind: "gtin", code: CODED_GTIN },
      { kind: "sku", code: "RMT-01" },
    ]);
    const [row] = await db()
      .select()
      .from(productCodes)
      .where(eq(productCodes.productId, productId));
    const { brandId } = await rowOf(productId);
    expect(row?.brandId).toBe(brandId);
  });

  it("trusts no style number from a stored page whose address is not https", async () => {
    const { productId, domain } = await pendingOnBrandSite();
    await storedPageAt(
      productId,
      Date.now() - 1000,
      "none",
      CODED_PAGE,
      `http://${domain}/products/tee`,
    );
    const fetchImpl = serving(CODED_PAGE);

    await consumeWith(productId, depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
    expect(await codesOf(productId)).toEqual([
      { kind: "gtin", code: CODED_GTIN },
    ]);
  });
});

/**
 * A pending product on its brand's own site, named apart from the page
 * the site serves ("Repeat Merino Tech Tee"), with a second link that read
 * OK.
 */
async function pendingNamedApart(): Promise<{
  productId: string;
  brandUrl: string;
}> {
  const { productId, domain } = await pendingOnBrandSite();
  await db()
    .update(products)
    .set({ name: "Bislett Pants", normalizedName: "bislett pants" })
    .where(eq(products.id, productId));
  await withOtherShop(productId);
  return { productId, brandUrl: `https://${domain}/products/tee` };
}

describe("handleEnrichmentBatch: a page is applied only when it agrees with the product (owner, 2026-12-11)", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("leaves the name, facts and codes of a product a brand page's name and codes do not agree with, marks its link not read OK, and returns the product to done", async () => {
    const { productId, brandUrl } = await pendingNamedApart();

    await consumeWith(productId, depsWith(serving(CODED_PAGE)));

    const row = await rowOf(productId);
    expect(row).toMatchObject({
      extractionStatus: "done",
      name: "Bislett Pants",
      sourceUrl: OTHER_SHOP,
    });
    expect(row.fabricComposition).toBeNull();
    expect(row.extracted).toBeNull();
    expect(await codesOf(productId)).toEqual([]);
    expect(await linkOf(productId, brandUrl)).toMatchObject({ readOk: false });
  });

  it("applies a page with a code already mapped to the product, under another name, and maps no more of its codes", async () => {
    const { productId, brandUrl } = await pendingNamedApart();
    const { brandId } = await rowOf(productId);
    await db().insert(productCodes).values({
      brandId,
      kind: "gtin",
      code: CODED_GTIN,
      productId,
      source: "other",
    });

    await consumeWith(productId, depsWith(serving(CODED_PAGE)));

    const row = await rowOf(productId);
    expect(row).toMatchObject({
      extractionStatus: "done",
      name: "Repeat Merino Tech Tee",
      fabricComposition: COMPOSITION,
    });
    expect(await codesOf(productId)).toEqual([
      { kind: "gtin", code: CODED_GTIN },
    ]);
    expect(await linkOf(productId, brandUrl)).toMatchObject({ readOk: true });
  });

  it("still names the page the facts came from, not a page read and set aside since (#2247)", async () => {
    const { productId } = await pendingNamedApart();
    await db()
      .update(products)
      .set({ name: "Repeat Merino Tech Tee" })
      .where(eq(products.id, productId));
    await storedPage(productId, TWO_HOURS_MS, "none", PAGE);
    await reextract(depsWith(serving(PAGE)), productId);
    const read = await getProductForDetail(db(), productId);
    expect(read?.extraction).toMatchObject({
      hasSpecs: true,
      sourceUrl: URL_UNDER_TEST,
    });

    // Then a newer page of another product, which is set aside.
    await db()
      .update(products)
      .set({ name: "Bislett Pants", normalizedName: "bislett pants" })
      .where(eq(products.id, productId));
    await storedPageAt(productId, Date.now(), "none", CODED_PAGE, OTHER_SHOP);
    const deps = depsWith(serving(PAGE));
    expect(await reextract(deps, productId)).toBeUndefined();
    const after = await getProductForDetail(db(), productId);
    expect(after?.extraction.sourceUrl).toBe(URL_UNDER_TEST);
  });

  it("applies nothing on the Desk's re-read of a page that does not agree, and leaves the status", async () => {
    const { productId } = await pendingNamedApart();
    await db()
      .update(products)
      .set({ extractionStatus: "failed" })
      .where(eq(products.id, productId));
    await storedPage(productId, 0, "none", CODED_PAGE);

    const deps = depsWith(serving(PAGE));
    expect(await reextract(deps, productId)).toBeUndefined();

    const row = await rowOf(productId);
    expect(row).toMatchObject({
      extractionStatus: "failed",
      name: "Bislett Pants",
    });
    expect(row.fabricComposition).toBeNull();
  });
});

describe("handleEnrichmentBatch: a stored page's read is the link's", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  it("records the read on the link it read, with the page's stock, and fetches nothing", async () => {
    const productId = await pendingProduct();
    await storedPage(productId, TWO_HOURS_MS, "none", OUT_OF_STOCK_PAGE);
    const fetchImpl = serving(PAGE);

    await consumeWith(productId, depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
    const link = await linkOf(productId);
    expect(link?.readOk).toBe(true);
    expect(link?.lastReadAt).toBeGreaterThan(0);
    expect(link?.availability).toBe("out_of_stock");
  });
});

describe("handleEnrichmentBatch: a page stored in the second its link was added", () => {
  let added = 0;

  beforeEach(async () => {
    await db().delete(rateLimits);
    added = nowSeconds() - 30;
  });

  async function linkAddedAt(productId: string): Promise<void> {
    await db()
      .update(productLinks)
      .set({ firstSeenAt: added })
      .where(eq(productLinks.productId, productId));
  }

  it("fetches again rather than trust a page from that second", async () => {
    const productId = await pendingProduct();
    await linkAddedAt(productId);
    await storedPageAt(productId, added * 1000 + 999, "text");
    const fetchImpl = serving(PAGE);

    // The sweep's send: no askedAt.
    await consumeSent([{ type: "enrich", productId }], depsWith(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reuses a page stored from the second after", async () => {
    const productId = await pendingProduct();
    await linkAddedAt(productId);
    await storedPageAt(productId, (added + 1) * 1000, "text");
    const fetchImpl = serving(PAGE);

    await consumeSent([{ type: "enrich", productId }], depsWith(fetchImpl));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("done");
  });
});

describe("handleEnrichmentBatch: the product is done last", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  afterEach(async () => {
    await db().run(sql`DROP TRIGGER IF EXISTS refuse_product_codes`);
  });

  it("leaves the product pending when mapping its codes fails, and a redelivery finishes the rest", async () => {
    const { productId } = await pendingOnBrandSite();
    await db().run(
      sql.raw(
        `CREATE TRIGGER refuse_product_codes BEFORE INSERT ON product_codes WHEN NEW.product_id = '${productId}' BEGIN SELECT RAISE(ABORT, 'codes refused'); END`,
      ),
    );
    const fetchImpl = serving(CODED_PAGE);
    const first = jobFor(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [first]),
      depsWith(fetchImpl),
    );

    expect(first.retry).toHaveBeenCalledTimes(1);
    expect(await statusOf(productId)).toBe("pending");

    await db().run(sql`DROP TRIGGER refuse_product_codes`);
    const again = jobFor(productId, "m2");
    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [again]),
      depsWith(fetchImpl),
    );

    expect(again.ack).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const row = await rowOf(productId);
    expect(row.extractionStatus).toBe("done");
    expect(row.name).toBe("Repeat Merino Tech Tee");
    expect(await codesOf(productId)).toHaveLength(2);
    const link = await linkOf(productId, String(row.sourceUrl));
    expect(link?.readOk).toBe(true);
  });
});

describe("handleEnrichmentBatch: a brand's link added while a retailer's page is read (design 364 §3)", () => {
  beforeEach(async () => {
    await db().delete(rateLimits);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads the brand's page once the retailer's read is done", async () => {
    const send = vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue(SENT);
    const productId = await pendingProduct();
    const { brandId } = await rowOf(productId);
    const brandPage = `https://${await listedDomainOf(brandId)}/products/tee`;
    // The save lands while the retailer's page is on its way.
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      await addProductLink(db(), { id: productId, brandId }, brandPage);
      return new Response(PAGE);
    });

    await consumeWith(productId, depsWith(fetchImpl));

    const row = await rowOf(productId);
    expect(row.sourceUrl).toBe(brandPage);
    expect(row.extractionStatus).toBe("pending");
    const retailer = await linkOf(productId);
    expect(retailer?.readOk).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "enrich", productId }),
    );

    await consumeSent(
      send.mock.calls.map(([job]) => enrichmentMessageSchema.parse(job)),
      depsWith(fetchImpl),
    );

    expect(fetchImpl.mock.calls.map(([input]) => urlOf(input))).toEqual([
      URL_UNDER_TEST,
      brandPage,
    ]);
    expect(await statusOf(productId)).toBe("done");
    const brandLink = await linkOf(productId, brandPage);
    expect(brandLink?.readOk).toBe(true);
    const renamed = await rowOf(productId);
    expect(renamed.name).toBe("Repeat Merino Tech Tee");
    // Read once: nothing more is owed.
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("asks for it on a redelivery that finds the product done and its page unread", async () => {
    const send = vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue(SENT);
    const productId = await pendingProduct({ extractionStatus: "done" });
    const { brandId } = await rowOf(productId);
    const brandPage = `https://${await listedDomainOf(brandId)}/products/tee`;
    await addProductLink(db(), { id: productId, brandId }, brandPage);
    const fetchImpl = serving(PAGE);
    const message = jobFor(productId);

    await handleEnrichmentBatch(
      batchOf("dialed-enrichment", [message]),
      depsWith(fetchImpl),
    );

    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await statusOf(productId)).toBe("pending");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "enrich", productId }),
    );
  });
});
