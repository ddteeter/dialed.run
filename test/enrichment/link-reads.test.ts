import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  brandDomains,
  brands,
  linkReads,
  productCodes,
  productLinks,
  productMatchDecisions,
  products,
  productSnapshots,
  wardrobeItems,
  rateLimits,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import type { ExtractedProduct } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { primaryDb } from "../../src/lib/sql/d1-session";
import {
  handleEnrichmentBatch,
  handleEnrichmentDlqBatch,
} from "../../src/modules/enrichment/consume";
import { enqueueEnrichment } from "../../src/modules/enrichment/enqueue";
import { markReadFailed } from "../../src/modules/enrichment/link-reads/consume";
import { keptProduct } from "../../src/modules/products/links/kept";
import {
  readProductLink,
  startingValuesFor,
  startingValuesForMany,
} from "../../src/modules/enrichment/link-reads/reads";
import { READ_DEADLINE_S } from "../../src/lib/contracts";
import { redispatchStalledReads } from "../../src/modules/enrichment/link-reads/sweep";
import type { EnrichmentMessage } from "../../src/modules/enrichment/queue-messages";
import { GLOBAL_SUBJECT } from "../../src/lib/contracts/rate-limits";
import { PageFetchError } from "../../src/modules/enrichment/bounds";
import {
  ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY,
  MODEL_CALLS_PER_HOUR,
  PAGE_FETCHES_PER_HOUR,
} from "../../src/modules/enrichment/spend-limit";
import { useReadOnSave } from "../../src/modules/enrichment/link-reads/attach";
import { createOrGetBrand } from "../../src/modules/products";
import { createOrGetProduct } from "../../src/modules/products/service";
import {
  addProductLink,
  recordLinkRead,
} from "../../src/modules/products/links";
import { isDeniedOnLanding } from "../../src/modules/safety/rules";
import { withFailingCount } from "../failing-count";
import { batchOf, fakeMessage } from "../queue-fakes";

/**
 * A pasted link's read (design 318) against a real D1 and R2, with only
 * the network and the model faked: the paste, what a read fills, the
 * consumer, the deadline, the save that names the product, and the sweep.
 */

const DAY_S = 24 * 60 * 60;

const PAGE = `<html><head>
<script type="application/ld+json">{"@type":"Product","name":"Repeat Merino Tech Tee","brand":{"@type":"Brand","name":"Janji"}}</script>
</head><body><p>Built for cold mornings.</p></body></html>`;

const MODEL_ANSWER: ExtractedProduct = {
  name: "Repeat Merino Tech Tee",
  type: "tee",
  layer: "base",
  fabric: "merino",
  fabricComposition: { verbatim: "47% merino wool, 53% nylon" },
};

function db() {
  return primaryCoreDb();
}

function aLink(): string {
  return `https://shop.example.com/products/${newUlid().toLowerCase()}`;
}

function keepingQueue() {
  const sent: EnrichmentMessage[] = [];
  return {
    sent,
    queue: {
      send: (message: EnrichmentMessage) => {
        sent.push(message);
        return Promise.resolve();
      },
    },
  };
}

function pasteDeps(denied: readonly string[] = []) {
  const { sent, queue } = keepingQueue();
  return {
    sent,
    deps: {
      queue,
      captureException: vi.fn(),
      isDenied: (url: string) => Promise.resolve(denied.includes(url)),
    },
  };
}

function consumerDeps(fetchImpl: typeof fetch) {
  return {
    db: db(),
    captureException: vi.fn(),
    fetchImpl,
    model: { extract: vi.fn(() => Promise.resolve(MODEL_ANSWER)) },
    isLandingDenied: isDeniedOnLanding,
  };
}

function serving(html: string, status = 200) {
  const impl: typeof fetch = () =>
    Promise.resolve(new Response(html, { status }));
  return vi.fn(impl);
}

async function readRow(readId: string) {
  const [row] = await db()
    .select()
    .from(linkReads)
    .where(eq(linkReads.id, readId));
  if (row === undefined) throw new Error("read vanished");
  return row;
}

async function insertRead(
  values: Partial<typeof linkReads.$inferInsert> = {},
): Promise<string> {
  const id = newUlid();
  const now = nowSeconds();
  const url = values.url ?? aLink();
  await db()
    .insert(linkReads)
    .values({
      id,
      url,
      status: "pending",
      claimedAt: now,
      createdAt: now,
      ...values,
    });
  // A read names a product when a save with its link did, and the save
  // added the link to the product (design 364 §2).
  if (typeof values.productId === "string") await linkTo(values.productId, url);
  return id;
}

async function linkTo(
  productId: string,
  url: string,
  seenAt?: number,
): Promise<void> {
  const [row] = await db()
    .select({ brandId: products.brandId })
    .from(products)
    .where(eq(products.id, productId));
  await addProductLink(
    db(),
    { id: productId, brandId: row?.brandId ?? "" },
    url,
    seenAt,
  );
}

async function aProduct(
  overrides: Partial<typeof products.$inferInsert> = {},
): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Merino Tech Tee ${newUlid()}`,
    createdBy: newUlid(),
  });
  if (Object.keys(overrides).length > 0) {
    await client
      .update(products)
      .set(overrides)
      .where(eq(products.id, product.id));
  }
  // A product's source is one of its links (design 364 §2).
  if (typeof overrides.sourceUrl === "string") {
    await linkTo(product.id, overrides.sourceUrl);
  }
  return product.id;
}

async function productRow(productId: string) {
  const [row] = await db()
    .select()
    .from(products)
    .where(eq(products.id, productId));
  if (row === undefined) throw new Error("product vanished");
  return row;
}

async function consume(
  readId: string,
  fetchImpl: typeof fetch,
  overrides: Partial<ReturnType<typeof consumerDeps>> = {},
) {
  const message = fakeMessage("m1", { type: "read-link", readId });
  const deps = { ...consumerDeps(fetchImpl), ...overrides };
  await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), deps);
  return { message, deps };
}

/**
A link that 302s to `landing`, which serves the page.
*/
function redirecting(link: string, landing: string, html = PAGE) {
  const impl: typeof fetch = (input) =>
    Promise.resolve(
      new Request(input).url === link
        ? new Response(undefined, {
            status: 302,
            headers: { location: landing },
          })
        : new Response(html),
    );
  return vi.fn(impl);
}

/**
 * A read that missed where it landed: failed with its try counted, no page
 * kept, and no model asked.
 */
async function expectLandedMiss(
  readId: string,
  outcome: Awaited<ReturnType<typeof consume>>,
): Promise<void> {
  expect(outcome.message.ack).toHaveBeenCalledOnce();
  const row = await readRow(readId);
  expect(row).toMatchObject({ status: "failed", tries: 1 });
  expect(row.snapshotR2Key).toBeNull();
  expect(row.extracted).toBeNull();
  expect(outcome.deps.model.extract).not.toHaveBeenCalled();
  expect(outcome.deps.captureException).not.toHaveBeenCalled();
  const kept = await env.MEDIA.list({ prefix: `link-reads/${readId}/` });
  expect(kept.objects).toEqual([]);
}

type Handle = ReturnType<typeof primaryCoreDb>;

function hasFrom(
  candidate: unknown,
): candidate is { from: (table: unknown) => unknown } {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "from" in candidate &&
    typeof candidate.from === "function"
  );
}

/**
What a read that finds no row chains to: `where(...).limit(...)`, empty.
*/
function nothing() {
  return { where: () => ({ limit: () => Promise.resolve([]) }) };
}

/**
 * `real`, watched: every `select().from(table)` is shown to `isBlind`,
 * which answers `true` to make that one read find nothing, as a read that
 * ran before another paste wrote, or after its row went, does. Every other
 * call is the real handle's.
 */
function watching(real: Handle, isBlind: (table: unknown) => boolean): Handle {
  return new Proxy(real, {
    get(target, prop): unknown {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (prop !== "select") return value.bind(target);
      return (...args: unknown[]) => {
        const builder: unknown = Reflect.apply(value, target, args);
        if (!hasFrom(builder)) return builder;
        return {
          from: (table: unknown) =>
            isBlind(table) ? nothing() : builder.from(table),
        };
      };
    },
  });
}

/**
`real`, whose first `looks` reads of a link's row find nothing.
*/
function blindToReads(real: Handle, looks: number): Handle {
  let remaining = looks;
  return watching(real, (table) => {
    if (table !== linkReads || remaining === 0) return false;
    remaining -= 1;
    return true;
  });
}

describe("readProductLink: the paste", () => {
  it("claims a new link's read, counts it, and sends it once", async () => {
    const { sent, deps } = pasteDeps();
    const runner = newUlid();
    const link = aLink();

    const answer = await readProductLink(db(), link, runner, deps);

    expect(answer).toMatchObject({ state: "pending", values: {} });
    const readId = answer.readId ?? "";
    expect(sent).toStrictEqual([{ type: "read-link", readId }]);
    const row = await readRow(readId);
    expect(row).toMatchObject({ url: link, status: "pending" });
    expect(row.claimedAt).not.toBeNull();
    const counts = await db()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, runner));
    expect(counts.map((count) => count.count)).toStrictEqual([1]);
  });

  it("answers a second paste of a link in flight from its row, sending and counting nothing", async () => {
    const link = aLink();
    const first = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );
    const { sent, deps } = pasteDeps();
    const runner = newUlid();

    const second = await readProductLink(db(), link, runner, deps);

    expect(second).toStrictEqual({
      readId: first.readId,
      state: "pending",
      values: {},
    });
    expect(sent).toStrictEqual([]);
    const counts = await db()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, runner));
    expect(counts).toStrictEqual([]);
  });

  it("stores the link as a product link is stored", async () => {
    const link = aLink();
    const answer = await readProductLink(
      db(),
      `${link}?utm_source=newsletter`,
      newUlid(),
      pasteDeps().deps,
    );
    expect(await readRow(answer.readId ?? "")).toMatchObject({ url: link });
  });

  it("refuses what is not a link, claiming nothing", async () => {
    const { sent, deps } = pasteDeps();
    expect(
      await readProductLink(db(), "not a link", newUlid(), deps),
    ).toStrictEqual({ state: "unread", reason: "not-a-link" });
    expect(sent).toStrictEqual([]);
  });

  it("refuses a denied link, claiming nothing", async () => {
    const link = aLink();
    const { sent, deps } = pasteDeps([link]);
    expect(await readProductLink(db(), link, newUlid(), deps)).toStrictEqual({
      state: "unread",
      reason: "denied",
    });
    expect(sent).toStrictEqual([]);
    const rows = await db()
      .select()
      .from(linkReads)
      .where(eq(linkReads.url, link));
    expect(rows).toStrictEqual([]);
  });

  it("past the runner's day, answers over-limit with when it ends, and writes no read", async () => {
    const runner = newUlid();
    const first = nowSeconds() - 3600;
    for (let i = 0; i < ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY; i += 1) {
      await readProductLink(db(), aLink(), runner, pasteDeps().deps, first);
    }
    const link = aLink();
    const { sent, deps } = pasteDeps();

    expect(await readProductLink(db(), link, runner, deps)).toStrictEqual({
      state: "unread",
      reason: "over-limit",
      // A day from the first read, not from this one or from midnight.
      until: first + 24 * 60 * 60,
    });
    expect(sent).toStrictEqual([]);
    const rows = await db()
      .select()
      .from(linkReads)
      .where(eq(linkReads.url, link));
    expect(rows).toStrictEqual([]);
  });

  it("fills a catalogue hit from the product, a person's edits included", async () => {
    const productId = await aProduct({
      categoryHint: "top",
      type: "halfZip",
      layer: "mid",
      weight: "heavy",
      fabric: "merino",
      windResistant: true,
      waterResistant: false,
    });
    const product = await productRow(productId);
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId,
      extracted: JSON.stringify({ name: "What the page once said" }),
    });

    const answer = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );

    expect(answer).toMatchObject({
      state: "filled",
      values: {
        name: product.name,
        category: "top",
        type: "halfZip",
        layer: "mid",
        weight: "heavy",
        fabric: "merino",
        windResistant: true,
        waterResistant: false,
      },
    });
    expect(answer.state === "filled" && answer.values.brand).toMatch(/^Brand /);
  });

  it("fills what the product leaves blank from what its read found, the product's own values first", async () => {
    const productId = await aProduct({ weight: "heavy" });
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId,
      extracted: JSON.stringify({
        weight: "light",
        layer: "outer",
        type: "jacket",
        categoryHint: "top",
        windResistant: true,
      }),
    });

    const answer = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );

    expect(answer).toMatchObject({
      state: "filled",
      values: {
        weight: "heavy",
        layer: "outer",
        type: "jacket",
        category: "top",
        windResistant: true,
      },
    });
  });

  it("fills a finished read from what it found", async () => {
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      extracted: JSON.stringify({
        name: "Repeat Merino Tech Tee",
        brand: "Janji",
        ...MODEL_ANSWER,
      }),
    });

    const answer = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );

    expect(answer).toMatchObject({
      state: "filled",
      values: {
        name: "Repeat Merino Tech Tee",
        brand: "Janji",
        category: "top",
        type: "tee",
        layer: "base",
        fabric: "merino",
      },
    });
  });

  it("answers a read that failed today as a miss, and asks nothing", async () => {
    const link = aLink();
    await insertRead({ url: link, status: "failed" });
    const { sent, deps } = pasteDeps();

    expect(await readProductLink(db(), link, newUlid(), deps)).toMatchObject({
      state: "missed",
      values: {},
    });
    expect(sent).toStrictEqual([]);
  });

  it("claims a read that failed more than a day ago afresh", async () => {
    const link = aLink();
    const long = nowSeconds() - DAY_S - 60;
    const readId = await insertRead({
      url: link,
      status: "failed",
      createdAt: long,
      claimedAt: long,
      tries: 3,
      snapshotR2Key: `link-reads/old/snapshot-1.html`,
      landedUrl: "https://elsewhere.example/old",
    });
    const { sent, deps } = pasteDeps();

    const answer = await readProductLink(db(), link, newUlid(), deps);

    expect(answer).toStrictEqual({ readId, state: "pending", values: {} });
    expect(sent).toStrictEqual([{ type: "read-link", readId }]);
    const row = await readRow(readId);
    expect(row.status).toBe("pending");
    expect(row.tries).toBeNull();
    // The page it failed on is fetched again, not read back, and where
    // it landed goes with it.
    expect(row.snapshotR2Key).toBeNull();
    expect(row.landedUrl).toBeNull();
  });

  it("never throws: a database that fails answers unread", async () => {
    const { deps } = pasteDeps();
    const answer = await readProductLink(
      primaryDb(env.DIALED_WEATHER),
      aLink(),
      newUlid(),
      deps,
    );
    expect(answer).toStrictEqual({ state: "unread", reason: "failed" });
    expect(deps.captureException).toHaveBeenCalledOnce();
  });

  it("reports a failed paste as the link read's, with nothing else", async () => {
    const { deps } = pasteDeps();
    await readProductLink(
      primaryDb(env.DIALED_WEATHER),
      aLink(),
      newUlid(),
      deps,
    );
    expect(deps.captureException).toHaveBeenCalledWith(expect.anything(), {
      surface: "link-read",
    });
  });

  it("answers from the row that won when another paste claimed the link first, sending nothing", async () => {
    const link = aLink();
    const winner = await insertRead({ url: link });
    const { sent, deps } = pasteDeps();
    const runner = newUlid();

    // This paste looked before the winner wrote: its first look finds nothing.
    const answer = await readProductLink(
      blindToReads(db(), 1),
      link,
      runner,
      deps,
    );

    expect(answer).toStrictEqual({
      readId: winner,
      state: "pending",
      values: {},
    });
    expect(sent).toStrictEqual([]);
    expect(deps.captureException).not.toHaveBeenCalled();
    const counts = await db()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, runner));
    expect(counts.map((count) => count.count)).toStrictEqual([1]);
  });

  it("answers a miss, quietly, when the row that won is gone by the time it is read", async () => {
    const link = aLink();
    await insertRead({ url: link });
    const { sent, deps } = pasteDeps();

    const blind = blindToReads(db(), 2);
    expect(await readProductLink(blind, link, newUlid(), deps)).toStrictEqual({
      state: "unread",
      reason: "failed",
    });
    expect(sent).toStrictEqual([]);
    expect(deps.captureException).not.toHaveBeenCalled();
  });

  it("answers pending when the send fails, reporting it for the sweep to re-send", async () => {
    const boom = new Error("queue down");
    const captureException = vi.fn();
    const link = aLink();

    const answer = await readProductLink(db(), link, newUlid(), {
      queue: { send: () => Promise.reject(boom) },
      captureException,
      isDenied: () => Promise.resolve(false),
    });

    expect(answer).toMatchObject({ state: "pending", values: {} });
    expect(captureException).toHaveBeenCalledOnce();
    expect(captureException).toHaveBeenCalledWith(boom, {
      surface: "link-read-send",
      readId: answer.readId,
    });
    expect(await readRow(answer.readId ?? "")).toMatchObject({
      status: "pending",
    });
  });

  it("does not ask again for a read still pending, however old its row", async () => {
    const link = aLink();
    const readId = await insertRead({
      url: link,
      createdAt: nowSeconds() - DAY_S - 60,
    });
    const { sent, deps } = pasteDeps();
    const runner = newUlid();

    expect(await readProductLink(db(), link, runner, deps)).toStrictEqual({
      readId,
      state: "pending",
      values: {},
    });
    expect(sent).toStrictEqual([]);
    const counts = await db()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, runner));
    expect(counts).toStrictEqual([]);
  });

  it("asks again, a day on, for a finished read that found no name and names no product (#1896)", async () => {
    const link = aLink();
    const now = nowSeconds();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      createdAt: now - DAY_S,
      claimedAt: now - DAY_S,
      snapshotR2Key: "link-reads/old/snapshot-1.html",
      landedUrl: link,
      extracted: JSON.stringify({ brand: "Janji" }),
    });
    const { deps, sent } = pasteDeps();

    const answer = await readProductLink(db(), link, newUlid(), deps, now);

    expect(answer).toStrictEqual({ readId, state: "pending", values: {} });
    expect(sent).toHaveLength(1);
    const row = await readRow(readId);
    expect(row).toMatchObject({
      status: "pending",
      createdAt: now,
      claimedAt: now,
    });
    // Nothing of the page it read is left to answer with.
    expect(row.snapshotR2Key).toBeNull();
    expect(row.landedUrl).toBeNull();
    expect(row.extracted).toBeNull();
    expect(row.rung).toBeNull();
  });

  it.each([
    ["found a name", { extracted: JSON.stringify({ name: "Rover Tee" }) }, 0],
    ["is not a day old", { extracted: "{}" }, 1],
  ])(
    "does not ask again for a finished read that %s",
    async (_why, values, younger) => {
      const link = aLink();
      const now = nowSeconds();
      await insertRead({
        url: link,
        status: "done",
        createdAt: now - DAY_S + younger,
        ...values,
      });
      const { deps, sent } = pasteDeps();

      await readProductLink(db(), link, newUlid(), deps, now);

      expect(sent).toStrictEqual([]);
    },
  );

  it("does not ask again for a finished read with no name whose link names a product", async () => {
    const link = aLink();
    const now = nowSeconds();
    await insertRead({
      url: link,
      status: "done",
      productId: await aProduct(),
      createdAt: now - DAY_S,
    });
    const { deps, sent } = pasteDeps();

    await readProductLink(db(), link, newUlid(), deps, now);

    expect(sent).toStrictEqual([]);
  });

  it("asks again for a read that failed exactly a day ago, and not a second sooner", async () => {
    const now = nowSeconds();
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "failed",
      createdAt: now - DAY_S,
      claimedAt: now - DAY_S,
    });
    const { sent, deps } = pasteDeps();

    expect(
      await readProductLink(db(), link, newUlid(), deps, now),
    ).toStrictEqual({ readId, state: "pending", values: {} });
    expect(sent).toStrictEqual([{ type: "read-link", readId }]);

    const sooner = aLink();
    await insertRead({
      url: sooner,
      status: "failed",
      createdAt: now - DAY_S + 1,
      claimedAt: now - DAY_S + 1,
    });
    expect(
      await readProductLink(db(), sooner, newUlid(), pasteDeps().deps, now),
    ).toMatchObject({ state: "missed" });
  });

  it("fills what a catalogue hit leaves blank from every field its read found", async () => {
    const productId = await aProduct();
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId,
      extracted: JSON.stringify({
        categoryHint: "bottom",
        type: "halfTights",
        layer: "base",
        weight: "light",
        fabric: "merino",
        windResistant: false,
        waterResistant: true,
      }),
    });

    expect(
      await readProductLink(db(), link, newUlid(), pasteDeps().deps),
    ).toMatchObject({
      state: "filled",
      values: {
        category: "bottom",
        type: "halfTights",
        layer: "base",
        weight: "light",
        fabric: "merino",
        windResistant: false,
        waterResistant: true,
      },
    });
  });

  it("keeps every field the product states over what its read found", async () => {
    const productId = await aProduct({
      categoryHint: "top",
      type: "tee",
      layer: "mid",
      weight: "heavy",
      fabric: "merino",
      windResistant: true,
      waterResistant: true,
    });
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId,
      extracted: JSON.stringify({
        categoryHint: "bottom",
        type: "halfTights",
        layer: "outer",
        weight: "light",
        fabric: "synthetic",
        windResistant: false,
        waterResistant: false,
      }),
    });

    expect(
      await readProductLink(db(), link, newUlid(), pasteDeps().deps),
    ).toMatchObject({
      state: "filled",
      values: {
        category: "top",
        type: "tee",
        layer: "mid",
        weight: "heavy",
        fabric: "merino",
        windResistant: true,
        waterResistant: true,
      },
    });
  });

  it("fills a hidden product's read from what it found, not from the product", async () => {
    const productId = await aProduct({ status: "hidden", weight: "heavy" });
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId,
      extracted: JSON.stringify({ brand: "Janji", layer: "base" }),
    });

    const answer = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );

    expect(answer.state).toBe("filled");
    expect(answer.state === "filled" && answer.values).toStrictEqual({
      brand: "Janji",
      layer: "base",
    });
  });
});

describe("startingValuesFor: the deadline", () => {
  it("is pending inside two minutes of the claim, and a miss from then on", async () => {
    const claimedAt = nowSeconds();
    const readId = await insertRead({ claimedAt });

    expect(
      await startingValuesFor(db(), readId, claimedAt + READ_DEADLINE_S - 1),
    ).toStrictEqual({ state: "pending", values: {} });
    expect(
      await startingValuesFor(db(), readId, claimedAt + READ_DEADLINE_S),
    ).toStrictEqual({ state: "missed", values: {} });
  });

  it("calls a read that finished with nothing to fill a miss", async () => {
    const readId = await insertRead({ status: "done", extracted: "{}" });
    expect(await startingValuesFor(db(), readId)).toStrictEqual({
      state: "missed",
      values: {},
    });
  });

  it("keeps a running read pending once a save has named its product, and filled from its deadline", async () => {
    const productId = await aProduct();
    const claimedAt = nowSeconds();
    const readId = await insertRead({ claimedAt, productId });

    const running = await startingValuesFor(
      db(),
      readId,
      claimedAt + READ_DEADLINE_S - 1,
    );
    expect(running.state).toBe("pending");
    expect(running.values.brand).toMatch(/^Brand /);
    const late = await startingValuesFor(
      db(),
      readId,
      claimedAt + READ_DEADLINE_S,
    );
    expect(late.state).toBe("filled");
    expect(late.values.brand).toBe(running.values.brand);
  });

  it("calls a read id that names nothing a miss", async () => {
    expect(await startingValuesFor(db(), newUlid())).toStrictEqual({
      state: "missed",
      values: {},
    });
  });

  it("answers many reads at once, each by its id", async () => {
    const done = await insertRead({
      status: "done",
      extracted: JSON.stringify({ brand: "Janji" }),
    });
    const pending = await insertRead();

    const many = await startingValuesForMany(db(), [done, pending, done]);

    expect(many).toStrictEqual(
      new Map([
        [done, { state: "filled", values: { brand: "Janji" } }],
        [pending, { state: "pending", values: {} }],
      ]),
    );
  });

  it("reads the products only of the reads that name one", async () => {
    let productReads = 0;
    const watched = watching(db(), (table) => {
      if (table === products) productReads += 1;
      return false;
    });
    const bare = await insertRead({
      status: "done",
      extracted: JSON.stringify({ brand: "Janji" }),
    });

    await startingValuesForMany(watched, [bare]);
    expect(productReads).toBe(0);

    const named = await insertRead({
      status: "done",
      productId: await aProduct(),
    });
    const many = await startingValuesForMany(watched, [bare, named]);
    expect(productReads).toBe(1);
    expect(many.get(named)?.values.brand).toMatch(/^Brand /);
  });
});

describe("the read-link job", () => {
  it("reads the page, keeps it, and writes what it found on the read", async () => {
    const readId = await insertRead();
    const fetchImpl = serving(PAGE);

    const { message } = await consume(readId, fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    const row = await readRow(readId);
    expect(row).toMatchObject({ status: "done", rung: "llm" });
    expect(row.tries).toBeNull();
    expect(JSON.parse(row.extracted ?? "")).toStrictEqual({
      name: "Repeat Merino Tech Tee",
      brand: "Janji",
      ...MODEL_ANSWER,
    });
    expect(row.snapshotR2Key).toMatch(
      new RegExp(String.raw`^link-reads/${readId}/snapshot-\d+\.html$`, "u"),
    );
    const stored = await env.MEDIA.get(row.snapshotR2Key ?? "");
    expect(await stored?.text()).toBe(PAGE);
    // Where it landed, kept with the page (design 364 §4).
    expect(row.landedUrl).toBe(row.url);
  });

  it("reads a page it already stored rather than fetching it again", async () => {
    const readId = await insertRead();
    await consume(readId, serving(PAGE));
    await db()
      .update(linkReads)
      .set({ status: "pending" })
      .where(eq(linkReads.id, readId));
    const fetchImpl = serving(PAGE);

    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await readRow(readId)).toMatchObject({ status: "done" });
  });

  it("acks a read that is not pending and does nothing", async () => {
    const readId = await insertRead({ status: "done", extracted: "{}" });
    const fetchImpl = serving(PAGE);

    const { message } = await consume(readId, fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails a read whose page refuses, counting the try", async () => {
    const readId = await insertRead();

    const { message, deps } = await consume(readId, serving("gone", 404));

    expect(message.ack).toHaveBeenCalledOnce();
    expect(await readRow(readId)).toMatchObject({ status: "failed", tries: 1 });
    expect(deps.captureException).toHaveBeenCalledOnce();
  });

  it.each([
    ["the shop's home page", "https://shop.example.com/"],
    ["a locale's home page", "https://shop.example.com/en-us/?ref=gone"],
  ])(
    "misses a read that lands on %s, before the model is asked",
    async (_, landing) => {
      const link = aLink();
      const readId = await insertRead({ url: link });
      const fetchImpl = redirecting(link, landing);

      const outcome = await consume(readId, fetchImpl);

      await expectLandedMiss(readId, outcome);
      // The redirect and the landing: nothing after it.
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    },
  );

  it("misses a read that lands somewhere denied, keeping nothing", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });
    const isLandingDenied = vi.fn(() => Promise.resolve(true));

    const outcome = await consume(
      readId,
      redirecting(link, "https://spam.example/tee"),
      { isLandingDenied },
    );

    await expectLandedMiss(readId, outcome);
    expect(isLandingDenied).toHaveBeenCalledWith(
      link,
      "https://spam.example/tee",
    );
  });

  it("asks safety about a landing on a home page, so a denied one is recorded", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });
    const isLandingDenied = vi.fn(() => Promise.resolve(false));

    const outcome = await consume(
      readId,
      redirecting(link, "https://spam.example/"),
      { isLandingDenied },
    );

    await expectLandedMiss(readId, outcome);
    expect(isLandingDenied).toHaveBeenCalledWith(link, "https://spam.example/");
  });

  it("names the page its answer read, though another delivery stored one meanwhile", async () => {
    const readId = await insertRead();
    const deps = consumerDeps(serving(PAGE));
    deps.model.extract.mockImplementation(async () => {
      // The other delivery stores its page while this one asks the model.
      await db()
        .update(linkReads)
        .set({
          snapshotR2Key: "link-reads/theirs.html",
          landedUrl: "https://theirs.example/p",
        })
        .where(eq(linkReads.id, readId));
      return MODEL_ANSWER;
    });

    await consume(readId, serving(PAGE), deps);

    const row = await readRow(readId);
    expect(row.status).toBe("done");
    // And where its own page landed, not where theirs did.
    expect(row.landedUrl).toBe(row.url);
    expect(row.snapshotR2Key).toMatch(
      new RegExp(String.raw`^link-reads/${readId}/snapshot-\d+\.html$`, "u"),
    );
  });

  it("leaves the page of a read another delivery finished during the fetch", async () => {
    const readId = await insertRead();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      await db()
        .update(linkReads)
        .set({ status: "done", snapshotR2Key: "link-reads/theirs.html" })
        .where(eq(linkReads.id, readId));
      return new Response(PAGE);
    });

    await consume(readId, fetchImpl);

    expect(await readRow(readId)).toMatchObject({
      status: "done",
      snapshotR2Key: "link-reads/theirs.html",
    });
  });

  it("reads a page that lands on another product's path as before", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });

    await consume(
      readId,
      redirecting(link, "https://shop.example.com/en-us/products/tee"),
    );

    expect(await readRow(readId)).toMatchObject({ status: "done" });
  });

  it("applies the answer to a product a save named inside the deadline", async () => {
    const productId = await aProduct();
    const readId = await insertRead({ productId });

    await consume(readId, serving(PAGE));

    expect(await productRow(productId)).toMatchObject({
      type: "tee",
      layer: "base",
      fabric: "merino",
      fabricComposition: "47% merino wool, 53% nylon",
      extractionStatus: "done",
    });
    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    const read = await readRow(readId);
    expect(snapshots.map((snapshot) => snapshot.r2Key)).toStrictEqual([
      read.snapshotR2Key,
    ]);
  });

  it("applies on a redelivery what an apply that threw after `done` owed, once", async () => {
    const productId = await aProduct();
    const readId = await insertRead({ productId });
    await consume(readId, serving(PAGE));
    // As if the apply had thrown: done, with nothing on the product.
    await db()
      .delete(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    await db()
      .update(products)
      .set({
        type: sql`NULL`,
        layer: sql`NULL`,
        fabric: sql`NULL`,
        fabricComposition: sql`NULL`,
        extracted: sql`NULL`,
        extractionStatus: "none",
      })
      .where(eq(products.id, productId));
    const fetchImpl = serving(PAGE);

    await consume(readId, fetchImpl);
    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await productRow(productId)).toMatchObject({
      type: "tee",
      extractionStatus: "done",
    });
    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    expect(snapshots).toHaveLength(1);
  });

  it("applies nothing on a redelivery of a done read with no page kept", async () => {
    const productId = await aProduct();
    const readId = await insertRead({
      productId,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
    });

    await consume(readId, serving(PAGE));

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "none",
    });
  });

  it("applies nothing on a redelivery past the deadline", async () => {
    const productId = await aProduct();
    const readId = await insertRead({ productId });
    await consume(readId, serving(PAGE));
    await db()
      .delete(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    await db()
      .update(linkReads)
      .set({ claimedAt: nowSeconds() - READ_DEADLINE_S })
      .where(eq(linkReads.id, readId));

    await consume(readId, serving(PAGE));

    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    expect(snapshots).toStrictEqual([]);
  });

  it("fills the type and layer of a piece saved while it ran", async () => {
    const productId = await aProduct();
    const readId = await insertRead({ productId });
    const pieceId = newUlid();
    await db().insert(wardrobeItems).values({
      id: pieceId,
      userId: newUlid(),
      category: "top",
      name: "Saved mid-read",
      productId,
      origin: "manual",
      createdAt: nowSeconds(),
    });

    await consume(readId, serving(PAGE));

    const [piece] = await db()
      .select()
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, pieceId));
    expect(piece).toMatchObject({ type: "tee", layer: "base" });
  });

  it("past the deadline, keeps the answer on the read and fills no product", async () => {
    const productId = await aProduct();
    const readId = await insertRead({
      productId,
      claimedAt: nowSeconds() - READ_DEADLINE_S,
    });

    await consume(readId, serving(PAGE));

    expect(await readRow(readId)).toMatchObject({ status: "done" });
    const product = await productRow(productId);
    expect(product.type).toBeNull();
    expect(product.layer).toBeNull();
    expect(product.fabric).toBeNull();
    // Nothing of the read is applied, and the product is handed to its
    // own enrichment instead (#2278).
    expect(product.extractionStatus).toBe("pending");
  });
});

describe("a save with a link that was read first", () => {
  it("applies a finished read to the named product, and queues and counts nothing", async () => {
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
    });
    const productId = await aProduct({ sourceUrl: link });
    const product = await productRow(productId);
    const runner = newUlid();

    expect(await enqueueEnrichment(db(), product, runner, vi.fn(), link)).toBe(
      "skipped",
    );

    expect(await productRow(productId)).toMatchObject({
      type: "tee",
      layer: "base",
      extractionStatus: "done",
    });
    expect(await readRow(readId)).toMatchObject({ productId });
    // The answer was in hand, so it costs the runner none of their day.
    const counted = await db()
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.subject, runner));
    expect(counted).toStrictEqual([]);
  });

  it("applies a read only to the product whose page it is", async () => {
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
    });
    // A product another page already sources, named under this link.
    const productId = await aProduct({ sourceUrl: aLink() });

    await enqueueEnrichment(
      db(),
      await productRow(productId),
      newUlid(),
      vi.fn(),
      link,
    );

    const product = await productRow(productId);
    expect(product.type).toBeNull();
    expect(product.layer).toBeNull();
  });

  it.each([
    ["no link", undefined],
    ["another page's link", "https://shop.example/another-page"],
  ])(
    "uses no read for a save with %s, though the product's own page was read",
    async (_, link) => {
      const own = aLink();
      await insertRead({
        url: own,
        status: "done",
        rung: "llm",
        extracted: JSON.stringify(MODEL_ANSWER),
      });
      const productId = await aProduct({ sourceUrl: own });

      await enqueueEnrichment(
        db(),
        await productRow(productId),
        newUlid(),
        vi.fn(),
        link,
      );

      const product = await productRow(productId);
      expect(product.type).toBeNull();
      expect(product.layer).toBeNull();
    },
  );

  it("applies a read the consumer finished between the save's look and its naming", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });
    const productId = await aProduct({ sourceUrl: link });
    const seen = await readRow(readId);
    await db()
      .update(linkReads)
      .set({
        status: "done",
        rung: "llm",
        extracted: JSON.stringify(MODEL_ANSWER),
      })
      .where(eq(linkReads.id, readId));

    expect(await useReadOnSave(db(), seen, productId)).toBe("applied");
    expect(await productRow(productId)).toMatchObject({
      type: "tee",
      extractionStatus: "done",
    });
    // The read is its link's too (design 364 §2).
    const [read] = await db()
      .select()
      .from(productLinks)
      .where(eq(productLinks.productId, productId));
    expect(read).toMatchObject({ url: link, readOk: true });
    expect(read?.availability).toBeNull();
    expect(read?.lastReadAt).toBeGreaterThan(0);
  });

  it("keeps what an applied read said of stock on its link", async () => {
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "jsonld",
      extracted: JSON.stringify({ ...MODEL_ANSWER, availability: "in_stock" }),
    });
    const productId = await aProduct({ sourceUrl: link });
    expect(await useReadOnSave(db(), await readRow(readId), productId)).toBe(
      "applied",
    );
    const [read] = await db()
      .select({ availability: productLinks.availability })
      .from(productLinks)
      .where(eq(productLinks.productId, productId));
    expect(read?.availability).toBe("in_stock");
  });

  it("applies a finished read once, however often the save is replayed", async () => {
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
      snapshotR2Key: `link-reads/${newUlid()}/snapshot-1.html`,
    });
    const productId = await aProduct({ sourceUrl: link });

    for (let i = 0; i < 2; i += 1) {
      await enqueueEnrichment(
        db(),
        await productRow(productId),
        newUlid(),
        vi.fn(),
        link,
      );
    }

    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    expect(snapshots).toHaveLength(1);
    // A replay answers as the first save did: the read is applied.
    expect(await useReadOnSave(db(), await readRow(readId), productId)).toBe(
      "applied",
    );
  });

  it("ends a product at done when the save's read is another product's page (#2133)", async () => {
    const { product, readId, link } = await onlyLinkApart();

    expect(
      await enqueueEnrichment(db(), product, newUlid(), vi.fn(), link),
    ).toBe("skipped");

    expect(await productRow(product.id)).toMatchObject({
      extractionStatus: "done",
      sourceUrl: link,
    });
    // The next save finds the same read, and changes nothing.
    const again = await productRow(product.id);
    expect(await enqueueEnrichment(db(), again, newUlid(), vi.fn(), link)).toBe(
      "skipped",
    );
    expect(await productRow(product.id)).toStrictEqual(again);
    expect(await readRow(readId)).toMatchObject({ status: "done" });
  });

  it("reads the brand's other link when the save's page is set aside", async () => {
    const { brand, product } = await brandWithProduct("Bislett Pants");
    const domain = await listedDomainOf(brand.id);
    const other = `https://${domain}/p/other`;
    const link = `https://${domain}/p/tee`;
    await linkTo(product.id, other, 1);
    // Seen last, so it is the one the product reads first.
    await linkTo(product.id, link, 2);
    await insertRead({
      url: link,
      status: "done",
      rung: "jsonld",
      landedUrl: link,
      extracted: JSON.stringify(MODEL_ANSWER),
    });
    const row = await productRow(product.id);
    expect(row.sourceUrl).toBe(link);

    expect(await enqueueEnrichment(db(), row, newUlid(), vi.fn(), link)).toBe(
      "queued",
    );

    expect(await productRow(product.id)).toMatchObject({
      extractionStatus: "pending",
      sourceUrl: other,
    });
  });

  it.each(["pending", "failed"] as const)(
    "leaves a %s product's status when a save's page is set aside",
    async (extractionStatus) => {
      const { product, readId } = await onlyLinkApart();
      await db()
        .update(products)
        .set({ extractionStatus })
        .where(eq(products.id, product.id));

      expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
        "apart",
      );

      expect(await productRow(product.id)).toMatchObject({ extractionStatus });
    },
  );

  it("names the product on a read still running, for the job to apply", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });
    const productId = await aProduct({ sourceUrl: link });

    expect(
      await enqueueEnrichment(
        db(),
        await productRow(productId),
        newUlid(),
        vi.fn(),
        link,
      ),
    ).toBe("skipped");

    expect(await readRow(readId)).toMatchObject({ productId });
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "none",
    });
  });

  it("keeps the product a running read named first, and asks another product's own enrichment", async () => {
    const link = aLink();
    const first = await aProduct();
    const readId = await insertRead({ url: link, productId: first });
    const second = await aProduct({ sourceUrl: link });

    expect(
      await enqueueEnrichment(
        db(),
        await productRow(second),
        newUlid(),
        vi.fn(),
        link,
      ),
    ).toBe("queued");

    expect(await readRow(readId)).toMatchObject({ productId: first });
    expect(await productRow(second)).toMatchObject({
      extractionStatus: "pending",
    });
  });

  it("waits on a running read that already names this product", async () => {
    const link = aLink();
    const productId = await aProduct({ sourceUrl: link });
    await insertRead({ url: link, productId });

    expect(
      await enqueueEnrichment(
        db(),
        await productRow(productId),
        newUlid(),
        vi.fn(),
        link,
      ),
    ).toBe("skipped");
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "none",
    });
  });

  it("asks the product's own enrichment when the read found nothing to apply", async () => {
    const link = aLink();
    await insertRead({
      url: link,
      status: "done",
      productId: await aProduct(),
    });
    const productId = await aProduct({ sourceUrl: link });

    expect(
      await enqueueEnrichment(
        db(),
        await productRow(productId),
        newUlid(),
        vi.fn(),
        link,
      ),
    ).toBe("queued");
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
  });
});

/**
A shop that refuses, and a proxy that answers for it with the page.
*/
const blockingTheShop: typeof fetch = (input) => {
  const { url } = new Request(input);
  return Promise.resolve(
    url.startsWith("https://api.firecrawl.dev/")
      ? Response.json({
          success: true,
          data: { rawHtml: PAGE, metadata: { statusCode: 200 } },
        })
      : new Response("blocked", { status: 403 }),
  );
};

async function spendTheHour(kind: "page-fetch" | "model-call", count: number) {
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

describe("the read-link job, at its edges", () => {
  // The spend counts are shared across tests, and D1 keeps them.
  beforeEach(async () => {
    await db().delete(rateLimits);
  });
  afterEach(async () => {
    await db().delete(rateLimits);
  });

  it("acks a message for a read that is not there, doing nothing", async () => {
    const fetchImpl = serving(PAGE);

    const { message } = await consume(newUlid(), fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("acks a read that already failed and does nothing", async () => {
    const readId = await insertRead({ status: "failed", tries: 1 });
    const fetchImpl = serving(PAGE);

    const { message, deps } = await consume(readId, fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.model.extract).not.toHaveBeenCalled();
    expect(await readRow(readId)).toMatchObject({
      status: "failed",
      tries: 1,
    });
  });

  it("fetches nothing once the hour's fetches are spent, and leaves the read pending for the sweep", async () => {
    await spendTheHour("page-fetch", PAGE_FETCHES_PER_HOUR);
    const readId = await insertRead();
    const fetchImpl = serving(PAGE);

    const { message, deps } = await consume(readId, fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.model.extract).not.toHaveBeenCalled();
    expect(deps.captureException).not.toHaveBeenCalled();
    const row = await readRow(readId);
    expect(row.status).toBe("pending");
    expect(row.snapshotR2Key).toBeNull();
    expect(row.tries).toBeNull();
  });

  it("keeps the page, and where it landed, and leaves the read pending when the hour's model calls are spent", async () => {
    await spendTheHour("model-call", MODEL_CALLS_PER_HOUR);
    const link = aLink();
    const landing = aLink();
    const readId = await insertRead({ url: link });
    const fetchImpl = redirecting(link, landing);

    const { message, deps } = await consume(readId, fetchImpl);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
    // The redirect and the landing.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(deps.model.extract).not.toHaveBeenCalled();
    const row = await readRow(readId);
    expect(row.status).toBe("pending");
    expect(row.extracted).toBeNull();
    // A try that reads the page back knows where it landed (design 364 §4).
    expect(row.landedUrl).toBe(landing);
    expect(row.snapshotR2Key).toMatch(
      new RegExp(String.raw`^link-reads/${readId}/snapshot-\d+\.html$`, "u"),
    );
    const stored = await env.MEDIA.get(row.snapshotR2Key ?? "");
    expect(await stored?.text()).toBe(PAGE);
  });

  it("fetches again when the page it stored is gone", async () => {
    const readId = await insertRead({
      snapshotR2Key: `link-reads/${newUlid()}/gone.html`,
    });
    const fetchImpl = serving(PAGE);

    await consume(readId, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledOnce();
    const row = await readRow(readId);
    expect(row.status).toBe("done");
    expect(row.snapshotR2Key).toMatch(
      new RegExp(String.raw`^link-reads/${readId}/snapshot-\d+\.html$`, "u"),
    );
  });

  it("looks up no page for a read that stored none", async () => {
    // What a lookup of a missing key would find if it were made.
    await env.MEDIA.put("null", "<html><body>not the page</body></html>");
    try {
      const readId = await insertRead();
      const fetchImpl = serving(PAGE);

      await consume(readId, fetchImpl);

      expect(fetchImpl).toHaveBeenCalledOnce();
      const row = await readRow(readId);
      expect(JSON.parse(row.extracted ?? "")).toMatchObject({
        name: "Repeat Merino Tech Tee",
      });
    } finally {
      await env.MEDIA.delete("null");
    }
  });

  it("spends the read's own proxy call when the shop refuses", async () => {
    const readId = await insertRead();
    const message = fakeMessage("m1", { type: "read-link", readId });

    await handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), {
      ...consumerDeps(vi.fn(blockingTheShop)),
      proxyApiKey: "fc-test",
    });

    expect(message.ack).toHaveBeenCalledOnce();
    expect(await readRow(readId)).toMatchObject({ status: "done" });
    const [spent] = await db()
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(
        and(
          eq(rateLimits.kind, "proxy-product"),
          eq(rateLimits.subject, readId),
        ),
      );
    expect(spent?.count).toBe(1);
  });

  it("retries, keeping the read pending, when the proxy count fails (#1883)", async () => {
    const readId = await insertRead();
    const before = await readRow(readId);
    const message = fakeMessage("m1", { type: "read-link", readId });

    await withFailingCount("proxy-call", () =>
      handleEnrichmentBatch(batchOf("dialed-enrichment", [message]), {
        ...consumerDeps(vi.fn(blockingTheShop)),
        proxyApiKey: "fc-test",
      }),
    );

    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expect(await readRow(readId)).toStrictEqual(before);
  });

  it("fails a read that gets a holding page, and keeps no page of it (#1896)", async () => {
    const readId = await insertRead();

    await consume(readId, serving("<p>System maintenance</p>"));

    const row = await readRow(readId);
    expect(row).toMatchObject({ status: "failed", tries: 1 });
    expect(row.snapshotR2Key).toBeNull();
  });

  it("reports a page that refuses, with the read it was for", async () => {
    const readId = await insertRead();

    const { deps } = await consume(readId, serving("gone", 404));

    expect(deps.captureException).toHaveBeenCalledOnce();
    expect(deps.captureException).toHaveBeenCalledWith(
      expect.any(PageFetchError),
      { surface: "link-read", readId },
    );
  });

  it("retries, keeping the read pending, when the model fails with an error that is no answer of its own", async () => {
    const readId = await insertRead();
    const deps = consumerDeps(serving(PAGE));
    deps.model.extract.mockRejectedValue(new Error("model outage"));

    const { message } = await consume(readId, serving(PAGE), deps);

    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expect(await readRow(readId)).toMatchObject({ status: "pending" });
  });

  it("leaves the answer of a read another delivery finished while the model was asked", async () => {
    const readId = await insertRead();
    const deps = consumerDeps(serving(PAGE));
    deps.model.extract.mockImplementation(async () => {
      await db()
        .update(linkReads)
        .set({
          status: "done",
          extracted: "{}",
          snapshotR2Key: "link-reads/theirs.html",
        })
        .where(eq(linkReads.id, readId));
      return MODEL_ANSWER;
    });

    const { message } = await consume(readId, serving(PAGE), deps);

    expect(message.ack).toHaveBeenCalledOnce();
    expect(message.retry).not.toHaveBeenCalled();
    expect(deps.captureException).not.toHaveBeenCalled();
    expect(await readRow(readId)).toMatchObject({
      status: "done",
      extracted: "{}",
      snapshotR2Key: "link-reads/theirs.html",
    });
  });
});

describe("a finished read, applied to the product a save named", () => {
  it("records its page with the rung that won, at the time of its claim", async () => {
    const productId = await aProduct();
    const claimedAt = nowSeconds() - 30;
    const readId = await insertRead({
      productId,
      claimedAt,
      createdAt: claimedAt - 70,
    });

    await consume(readId, serving(PAGE));

    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      rung: "llm",
      fetchedAt: claimedAt * 1000,
    });
  });

  it("fills only the pieces saved since its claim, not since the paste", async () => {
    const productId = await aProduct();
    const claimedAt = nowSeconds() - 30;
    const readId = await insertRead({
      productId,
      claimedAt,
      createdAt: claimedAt - 70,
    });
    const before = newUlid();
    const during = newUlid();
    const savePiece = (id: string, createdAt: number) =>
      db().insert(wardrobeItems).values({
        id,
        userId: newUlid(),
        category: "top",
        name: "A piece",
        productId,
        origin: "manual",
        createdAt,
      });
    await savePiece(before, claimedAt - 40);
    await savePiece(during, nowSeconds());

    await consume(readId, serving(PAGE));

    const [earlier] = await db()
      .select()
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, before));
    const [later] = await db()
      .select()
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, during));
    expect(earlier?.type).toBeNull();
    expect(later?.type).toBe("tee");
  });

  it("records a read with no rung as none, and with no claim at its creation", async () => {
    const createdAt = nowSeconds() - 500;
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      extracted: JSON.stringify(MODEL_ANSWER),
      snapshotR2Key: `link-reads/${newUlid()}/snapshot-1.html`,
      createdAt,
    });
    await db()
      .update(linkReads)
      .set({ claimedAt: sql`NULL` })
      .where(eq(linkReads.id, readId));
    const productId = await aProduct({ sourceUrl: link });

    expect(await useReadOnSave(db(), await readRow(readId), productId)).toBe(
      "applied",
    );

    const [snapshot] = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, productId));
    expect(snapshot).toMatchObject({
      rung: "none",
      fetchedAt: createdAt * 1000,
    });
  });

  it("uses no read that is not there", async () => {
    expect(await useReadOnSave(db(), undefined, await aProduct())).toBe("none");
  });

  it("uses no read that finished with nothing found, and does not name the product on it", async () => {
    const readId = await insertRead({ url: aLink(), status: "done" });
    const read = await readRow(readId);

    expect(await useReadOnSave(db(), read, await aProduct())).toBe("none");
    expect(await readRow(readId)).toStrictEqual(read);
  });

  it("uses no failed read, and does not name the product on it", async () => {
    const readId = await insertRead({
      status: "failed",
      extracted: JSON.stringify(MODEL_ANSWER),
    });

    expect(
      await useReadOnSave(db(), await readRow(readId), await aProduct()),
    ).toBe("none");

    const after = await readRow(readId);
    expect(after.productId).toBeNull();
  });

  it("applies nothing from a read that failed after the save looked at it", async () => {
    const link = aLink();
    const readId = await insertRead({ url: link });
    // The product reads the read's link, so only the failure stops it.
    const productId = await aProduct({ sourceUrl: link });
    const seen = await readRow(readId);
    await db()
      .update(linkReads)
      .set({ status: "failed", tries: 1 })
      .where(eq(linkReads.id, readId));

    expect(await useReadOnSave(db(), seen, productId)).toBe("none");

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "none",
    });
    const [kept] = await db()
      .select({ readOk: productLinks.readOk })
      .from(productLinks)
      .where(eq(productLinks.productId, productId));
    expect(kept?.readOk).toBeNull();
  });

  it("waits on a running read that names this product, and not on one that names another", async () => {
    const productId = await aProduct();
    const waiting = await readRow(await insertRead());
    const elsewhere = await readRow(
      await insertRead({ productId: await aProduct() }),
    );

    expect(await useReadOnSave(db(), waiting, productId)).toBe("waiting");
    expect(await useReadOnSave(db(), elsewhere, productId)).toBe("none");
  });
});

describe("redispatchStalledReads", () => {
  it("re-sends a read pending past its grace, and gives up on one a day old", async () => {
    const now = nowSeconds();
    const stalled = await insertRead({ claimedAt: now - 16 * 60 });
    const fresh = await insertRead({ claimedAt: now });
    const dayOld = await insertRead({ claimedAt: now - DAY_S - 60 });
    const { sent, queue } = keepingQueue();
    const anomalies: string[] = [];

    await redispatchStalledReads(db(), anomalies, {
      queue,
      captureException: vi.fn(),
    });

    const resent = sent
      .filter((message) => message.type === "read-link")
      .map((message) => ("readId" in message ? message.readId : ""));
    expect(resent).toContain(stalled);
    expect(resent).not.toContain(fresh);
    expect(resent).not.toContain(dayOld);
    expect(await readRow(dayOld)).toMatchObject({ status: "failed" });
    expect(await readRow(fresh)).toMatchObject({ status: "pending" });
    expect(anomalies.at(-1)).toMatch(/link read\(s\) unfinished/u);
  });

  it("leaves a read alone until its fifteen minutes of grace are over", async () => {
    const waiting = await insertRead({ claimedAt: nowSeconds() - 14 * 60 });
    const { sent, queue } = keepingQueue();

    await redispatchStalledReads(db(), [], {
      queue,
      captureException: vi.fn(),
    });

    const resent = sent.map((message) =>
      "readId" in message ? message.readId : "",
    );
    expect(resent).not.toContain(waiting);
    expect(await readRow(waiting)).toMatchObject({ status: "pending" });
  });

  it("reports a read it could not re-send, naming the read", async () => {
    const stalled = await insertRead({ claimedAt: nowSeconds() - 16 * 60 });
    const boom = new Error("queue down");
    const captureException = vi.fn();

    await redispatchStalledReads(db(), [], {
      queue: { send: () => Promise.reject(boom) },
      captureException,
    });

    expect(captureException).toHaveBeenCalledWith(boom, {
      surface: "link-read-redispatch",
      readId: stalled,
    });
  });
});

describe("markReadFailed", () => {
  it("fails a pending read and counts the try", async () => {
    const readId = await insertRead();

    await markReadFailed({ db: db(), captureException: vi.fn() }, readId);

    expect(await readRow(readId)).toMatchObject({ status: "failed", tries: 1 });
  });

  it("leaves a read another delivery finished alone, and does not throw", async () => {
    const readId = await insertRead({ status: "done" });

    await expect(
      markReadFailed({ db: db(), captureException: vi.fn() }, readId),
    ).resolves.toBeUndefined();

    expect(await readRow(readId)).toMatchObject({ status: "done" });
  });
});

describe("keptProduct", () => {
  it("is undefined for a product that is not there, link or no link", async () => {
    const missing = newUlid();

    expect(await keptProduct(db(), missing, aLink())).toBeUndefined();
    expect(await keptProduct(db(), missing, undefined)).toBeUndefined();
  });

  it("answers the row as it stands when the edit carries no link", async () => {
    const productId = await aProduct();
    // A source the row holds with no link behind it: a follow would clear it.
    await db()
      .update(products)
      .set({ sourceUrl: "https://old.example.com/page" })
      .where(eq(products.id, productId));

    const kept = await keptProduct(db(), productId, undefined);

    expect(kept).toStrictEqual(await productRow(productId));
    expect(kept?.sourceUrl).toBe("https://old.example.com/page");
  });

  it("adds the edit's link and answers the source the product now follows", async () => {
    const productId = await aProduct();
    const link = aLink();

    const kept = await keptProduct(db(), productId, link);

    const stored = await productRow(productId);
    expect(kept?.id).toBe(productId);
    expect(kept?.sourceUrl).toBe(stored.sourceUrl);
    expect(kept?.sourceUrl).toBe(link);
    const links = await db()
      .select({ url: productLinks.url })
      .from(productLinks)
      .where(eq(productLinks.productId, productId));
    expect(links.map((one) => one.url)).toStrictEqual([link]);
  });
});

function pageOf(brand: string, name: string, extra = {}) {
  return `<html><head><script type="application/ld+json">${JSON.stringify({
    "@type": "Product",
    name,
    brand: { "@type": "Brand", name: brand },
    ...extra,
  })}</script></head><body>a page</body></html>`;
}

async function brandWithProduct(name: string) {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  const product = await createOrGetProduct(db(), {
    brandId: brand.id,
    name,
    createdBy: newUlid(),
  });
  return { brand, product };
}

const GTIN = { kind: "gtin", code: "04006381333931" };
const SKU = { kind: "sku", code: "RMT-1" };

/**
The brand's page of "Repeat Merino Tech Tee", with a GTIN and a style number.
*/
function brandPage(brand: string): string {
  return pageOf(brand, "Repeat Merino Tech Tee", {
    sku: "rmt-1",
    gtin13: "4006381333931",
  });
}

async function decisionsOf(brandId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.brandId, brandId));
}

async function codesOf(productId: string) {
  return db()
    .select({ kind: productCodes.kind, code: productCodes.code })
    .from(productCodes)
    .where(eq(productCodes.productId, productId))
    .orderBy(productCodes.kind);
}

/**
A domain put on the brand's list, unique to the test.
*/
async function listedDomainOf(brandId: string): Promise<string> {
  const domain = `${newUlid().toLowerCase()}.example`;
  await db()
    .insert(brandDomains)
    .values({ domain, brandId, addedBy: "test", createdAt: 1 });
  return domain;
}

/**
 * A finished read of the brand's page of "Repeat Merino Tech Tee", landed
 * on the brand's list, for a product named apart ("Bislett Pants") that
 * also has a shop's link read OK.
 */
async function readApart() {
  const { brand, product } = await brandWithProduct("Bislett Pants");
  const brandLink = `https://${await listedDomainOf(brand.id)}/p/tee`;
  const otherLink = aLink();
  await linkTo(product.id, otherLink);
  await recordLinkRead(db(), product, otherLink, { ok: true });
  await linkTo(product.id, brandLink);
  const readId = await insertRead({
    url: brandLink,
    status: "done",
    rung: "jsonld",
    landedUrl: brandLink,
    snapshotR2Key: `link-reads/${newUlid()}/snapshot-1.html`,
    extracted: JSON.stringify({ ...MODEL_ANSWER, codes: [SKU, GTIN] }),
  });
  return { brand, product, brandLink, otherLink, readId };
}

/**
 * A product nothing has read, whose one link has a finished read of a page
 * named otherwise.
 */
async function onlyLinkApart() {
  const { product } = await brandWithProduct("Bislett Pants");
  const link = aLink();
  await linkTo(product.id, link);
  const readId = await insertRead({
    url: link,
    status: "done",
    rung: "jsonld",
    landedUrl: link,
    extracted: JSON.stringify(MODEL_ANSWER),
  });
  return { product: await productRow(product.id), link, readId };
}

/**
 * A finished read of "Repeat Merino Tech Tee", a product of that name
 * whose link it is, and the read's row: landed at `landing`, or with no
 * landing kept.
 */
async function readOfNamedProduct(landing: "none" | "own page") {
  const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
  const link = aLink();
  await linkTo(product.id, link);
  const readId = await insertRead({
    url: link,
    status: "done",
    rung: "jsonld",
    landedUrl: landing === "none" ? undefined : link,
    extracted: JSON.stringify(MODEL_ANSWER),
  });
  return { brand, product, read: await readRow(readId) };
}

/**
How many times `useReadOnSave` reads `products` to apply a read.
*/
async function productReadsApplying(
  read: Awaited<ReturnType<typeof readOfNamedProduct>>,
): Promise<number> {
  let reads = 0;
  const counted = watching(db(), (table) => {
    if (table === products) reads += 1;
    return false;
  });
  expect(await useReadOnSave(counted, read.read, read.product.id)).toBe(
    "applied",
  );
  return reads;
}

describe("a read applied, by where it landed (design 364 §3–4)", () => {
  it("maps no code from a brand's page that gave none", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const brandLink = `https://${await listedDomainOf(brand.id)}/p/tee`;
    await linkTo(product.id, brandLink);
    const readId = await insertRead({
      url: brandLink,
      status: "done",
      rung: "jsonld",
      landedUrl: brandLink,
      extracted: JSON.stringify(MODEL_ANSWER),
    });
    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "applied",
    );
    expect(await codesOf(product.id)).toEqual([]);
  });

  it("looks for no rename from a read that kept no landing", async () => {
    const unlanded = await productReadsApplying(
      await readOfNamedProduct("none"),
    );
    // The other half: a read that landed asks whether its page renames.
    const landed = await productReadsApplying(
      await readOfNamedProduct("own page"),
    );
    expect(unlanded).toBeLessThan(landed);
  });
});

describe("a read finds the existing product its page is (design 364 §5)", () => {
  it("names the product a known brand's page is, and changes nothing of it", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    // The product already has a link, read OK, which it reads from.
    const known = aLink();
    await linkTo(product.id, known);
    await recordLinkRead(db(), { id: product.id, brandId: brand.id }, known, {
      ok: true,
    });
    const before = await productRow(product.id);
    const link = aLink();
    const readId = await insertRead({ url: link });

    await consume(
      readId,
      serving(
        pageOf(brand.name, `${brand.name} Repeat Merino Tech Tee | Shop`, {
          gtin13: "4006381333931",
          offers: { availability: "https://schema.org/OutOfStock" },
        }),
      ),
    );

    // F fills from the catalogue's product, a hit.
    expect(await readRow(readId)).toMatchObject({
      status: "done",
      productId: product.id,
    });
    const [logged] = await decisionsOf(brand.id);
    expect(logged).toMatchObject({ path: "read", rule: "exact" });
    // A paste is not a save: the product, its links and codes are as they were.
    expect(await productRow(product.id)).toEqual(before);
    const links = await db()
      .select({ url: productLinks.url })
      .from(productLinks)
      .where(eq(productLinks.productId, product.id));
    expect(links).toEqual([{ url: known }]);
    expect(await codesOf(product.id)).toEqual([]);
  });

  it("applies nothing to the product whose reads link a paste read, with no save", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const link = aLink();
    await linkTo(product.id, link);
    const before = await productRow(product.id);
    const readId = await insertRead({ url: link });

    await consume(readId, serving(brandPage(brand.name)));
    // A redelivery of the finished read applies nothing either.
    await consume(readId, serving(brandPage(brand.name)));

    expect(await readRow(readId)).toMatchObject({
      status: "done",
      productId: product.id,
    });
    expect(await productRow(product.id)).toEqual(before);
    expect(await codesOf(product.id)).toEqual([]);
    const snapshots = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, product.id));
    expect(snapshots).toEqual([]);
    const [kept] = await db()
      .select({ lastReadAt: productLinks.lastReadAt })
      .from(productLinks)
      .where(eq(productLinks.productId, product.id));
    expect(kept?.lastReadAt).toBeNull();
  });

  it("applies that paste's read once a save names the product with its link", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const link = aLink();
    await linkTo(product.id, link);
    const readId = await insertRead({ url: link });
    await consume(readId, serving(brandPage(brand.name)));

    expect(
      await enqueueEnrichment(
        db(),
        await productRow(product.id),
        newUlid(),
        vi.fn(),
        link,
      ),
    ).toBe("skipped");

    expect(await productRow(product.id)).toMatchObject({
      type: "tee",
      fabric: "merino",
      extractionStatus: "done",
    });
    expect(await codesOf(product.id)).toEqual([GTIN]);
  });

  it("applies a read to the product a save named while it ran, though the page matched it too", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const link = aLink();
    await linkTo(product.id, link);
    const readId = await insertRead({ url: link });
    // The save names the read between the consumer's look and its finish.
    const saved: string[] = [];
    const fetchImpl: typeof fetch = async () => {
      saved.push(await useReadOnSave(db(), await readRow(readId), product.id));
      return new Response(brandPage(brand.name));
    };

    await consume(readId, vi.fn(fetchImpl));

    expect(saved).toEqual(["waiting"]);
    expect(await decisionsOf(brand.id)).toMatchObject([
      { productId: product.id },
    ]);
    expect(await productRow(product.id)).toMatchObject({
      type: "tee",
      extractionStatus: "done",
    });
  });

  it("keeps the product a save named while it ran over the one the page matched, and applies to it", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const link = aLink();
    await linkTo(product.id, link);
    const named = await aProduct({ sourceUrl: link });
    const readId = await insertRead({ url: link });
    const fetchImpl: typeof fetch = async () => {
      await useReadOnSave(db(), await readRow(readId), named);
      return new Response(brandPage(brand.name));
    };

    await consume(readId, vi.fn(fetchImpl));

    expect(await readRow(readId)).toMatchObject({ productId: named });
    expect(await productRow(named)).toMatchObject({ type: "tee" });
    const matched = await productRow(product.id);
    expect(matched.type).toBeNull();
  });

  it("takes the brand from a domain on its list, whatever the page says", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const domain = await listedDomainOf(brand.id);
    const readId = await insertRead({ url: `https://eu.${domain}/p/tee` });

    await consume(
      readId,
      serving(pageOf("Some Shop", "Repeat Merino Tech Tee", { sku: "rmt-1" })),
    );

    expect(await readRow(readId)).toMatchObject({ productId: product.id });
    const [logged] = await decisionsOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      domain: `eu.${domain}`,
      isBrandPage: true,
    });
    // Mapped only once a save names the product.
    expect(await codesOf(product.id)).toEqual([]);
  });

  it("matches a page read back from R2 as no brand's when its landing was not kept", async () => {
    const { brand } = await brandWithProduct("Repeat Merino Tech Tee");
    const domain = await listedDomainOf(brand.id);
    const readId = await insertRead({ url: `https://${domain}/p/tee` });
    const key = `link-reads/${readId}/snapshot-1.html`;
    await env.MEDIA.put(
      key,
      pageOf("Some Shop", "Repeat Merino Tech Tee", { sku: "rmt-1" }),
    );
    await db()
      .update(linkReads)
      .set({ snapshotR2Key: key })
      .where(eq(linkReads.id, readId));
    const fetchImpl = serving("unused");

    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    // The pasted address is the brand's, but where it landed is not known.
    const read = await readRow(readId);
    expect(read.status).toBe("done");
    expect(read.productId).toBeNull();
    expect(read.landedUrl).toBeNull();
    expect(await decisionsOf(brand.id)).toEqual([]);
  });

  it("matches a page read back from R2 by where it landed, kept with it", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const domain = await listedDomainOf(brand.id);
    // A shop's link that landed on the brand's page, which a try stored.
    const readId = await insertRead();
    const key = `link-reads/${readId}/snapshot-1.html`;
    await env.MEDIA.put(
      key,
      pageOf("Some Shop", "Repeat Merino Tech Tee", { sku: "rmt-1" }),
    );
    await db()
      .update(linkReads)
      .set({ snapshotR2Key: key, landedUrl: `https://eu.${domain}/p/tee` })
      .where(eq(linkReads.id, readId));
    const fetchImpl = serving("unused");

    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await readRow(readId)).toMatchObject({
      status: "done",
      productId: product.id,
      landedUrl: `https://eu.${domain}/p/tee`,
    });
    const [logged] = await decisionsOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      domain: `eu.${domain}`,
      isBrandPage: true,
    });
  });

  it("logs a redelivered read's decision once, and a read claimed again anew", async () => {
    const { brand, product } = await brandWithProduct("Repeat Merino Tech Tee");
    const readId = await insertRead();
    const page = serving(pageOf(brand.name, "Repeat Merino Tech Tee"));
    const again = async (claimedAt?: number) => {
      // As a delivery that logged its decision and threw before `done`.
      await db()
        .update(linkReads)
        .set({ status: "pending", productId: sql`NULL`, claimedAt })
        .where(eq(linkReads.id, readId));
      await consume(readId, page);
    };

    await consume(readId, page);
    await again();
    const { claimedAt } = await readRow(readId);
    expect(await readRow(readId)).toMatchObject({ productId: product.id });
    const decided = await decisionsOf(brand.id);
    expect(decided.map((row) => row.id)).toEqual([
      `${readId}.${String(claimedAt)}`,
    ]);

    await again(Number(claimedAt) + 1);
    expect(await decisionsOf(brand.id)).toHaveLength(2);
  });

  it("applied where it landed on the brand's list, names the product and maps its codes", async () => {
    const { brand, product } = await brandWithProduct("Merino Tech Tee LS");
    const domain = await listedDomainOf(brand.id);
    const readId = await insertRead({
      url: `https://${domain}/p/tee`,
      productId: product.id,
    });

    await consume(readId, serving(brandPage(brand.name)));

    expect(await productRow(product.id)).toMatchObject({
      name: "Repeat Merino Tech Tee",
    });
    expect(await codesOf(product.id)).toEqual([GTIN, SKU]);
  });

  it("applied where a brand's link landed at a shop, maps its GTIN only and names nothing", async () => {
    const { brand, product } = await brandWithProduct("Merino Tech Tee LS");
    const domain = await listedDomainOf(brand.id);
    const link = `https://${domain}/p/tee`;
    const readId = await insertRead({ url: link, productId: product.id });

    await consume(readId, redirecting(link, aLink(), brandPage(brand.name)));

    expect(await readRow(readId)).toMatchObject({ status: "done" });
    expect(await productRow(product.id)).toMatchObject({
      name: "Merino Tech Tee LS",
    });
    expect(await codesOf(product.id)).toEqual([GTIN]);
  });

  it("applied on a save of a read whose landing was not kept, maps its GTIN only and names nothing", async () => {
    const { brand, product } = await brandWithProduct("Merino Tech Tee LS");
    const link = `https://${await listedDomainOf(brand.id)}/p/tee`;
    await linkTo(product.id, link);
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "jsonld",
      extracted: JSON.stringify({
        name: "Repeat Merino Tech Tee",
        codes: [SKU, GTIN],
      }),
    });

    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "applied",
    );

    expect(await productRow(product.id)).toMatchObject({
      name: "Merino Tech Tee LS",
    });
    expect(await codesOf(product.id)).toEqual([GTIN]);
  });

  it("applied on a save of a read that landed on the brand's list, names the product and maps its codes", async () => {
    const { brand, product } = await brandWithProduct("Merino Tech Tee LS");
    const domain = await listedDomainOf(brand.id);
    // A shop's link, which the read followed to the brand's own page.
    const link = aLink();
    await linkTo(product.id, link);
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "jsonld",
      landedUrl: `https://${domain}/p/tee`,
      extracted: JSON.stringify({
        name: "Repeat Merino Tech Tee",
        codes: [SKU, GTIN],
      }),
    });

    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "applied",
    );

    expect(await productRow(product.id)).toMatchObject({
      name: "Repeat Merino Tech Tee",
    });
    expect(await codesOf(product.id)).toEqual([GTIN, SKU]);
  });

  it("applied on a redelivery of a read that landed on the brand's list, names the product and maps its codes", async () => {
    const { brand, product } = await brandWithProduct("Merino Tech Tee LS");
    const domain = await listedDomainOf(brand.id);
    // Done, its apply thrown before anything reached the product.
    const readId = await insertRead({
      productId: product.id,
      status: "done",
      rung: "jsonld",
      snapshotR2Key: `link-reads/${newUlid()}/snapshot-1.html`,
      landedUrl: `https://${domain}/p/tee`,
      extracted: JSON.stringify({
        name: "Repeat Merino Tech Tee",
        codes: [SKU, GTIN],
      }),
    });
    const fetchImpl = serving("unused");

    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await productRow(product.id)).toMatchObject({
      name: "Repeat Merino Tech Tee",
    });
    expect(await codesOf(product.id)).toEqual([GTIN, SKU]);
  });

  it("applies nothing on a save of a read whose page does not agree with the product, and marks its link not read OK", async () => {
    const { product, brandLink, otherLink, readId } = await readApart();

    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "apart",
    );

    const row = await productRow(product.id);
    expect(row).toMatchObject({ name: "Bislett Pants", sourceUrl: otherLink });
    expect(row.fabricComposition).toBeNull();
    expect(row.extracted).toBeNull();
    expect(await codesOf(product.id)).toEqual([]);
    const [link] = await db()
      .select({ readOk: productLinks.readOk })
      .from(productLinks)
      .where(eq(productLinks.url, brandLink));
    expect(link).toEqual({ readOk: false });
    const recorded = await db()
      .select()
      .from(productSnapshots)
      .where(eq(productSnapshots.productId, product.id));
    expect(recorded).toEqual([]);
  });

  it("applies a read whose page has a code already mapped to the product, under another name, and maps no more of its codes", async () => {
    const { brand, product, readId } = await readApart();
    await db().insert(productCodes).values({
      brandId: brand.id,
      kind: "gtin",
      code: GTIN.code,
      productId: product.id,
      source: "other",
    });

    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "applied",
    );

    expect(await productRow(product.id)).toMatchObject({
      name: "Repeat Merino Tech Tee",
      fabricComposition: "47% merino wool, 53% nylon",
    });
    expect(await codesOf(product.id)).toEqual([GTIN]);
  });

  it("maps the codes of a read matched to the product, under another name", async () => {
    const { brand, product, readId } = await readApart();
    await db().insert(productCodes).values({
      brandId: brand.id,
      kind: "gtin",
      code: GTIN.code,
      productId: product.id,
      source: "other",
    });
    const { claimedAt } = await readRow(readId);
    await db()
      .insert(productMatchDecisions)
      .values({
        id: `${readId}.${String(claimedAt)}`,
        createdAt: 1,
        brandId: brand.id,
        path: "read",
        facts: "{}",
        candidates: "[]",
        rule: "code",
        productId: product.id,
      });

    expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
      "applied",
    );

    expect(await codesOf(product.id)).toEqual([GTIN, SKU]);
  });

  it("names nothing, and adds no brand, for a brand nobody has typed", async () => {
    const unknown = `Unknown ${newUlid()}`;
    const readId = await insertRead();

    await consume(readId, serving(pageOf(unknown, "Some Tee")));

    const read = await readRow(readId);
    expect(read.status).toBe("done");
    expect(read.productId).toBeNull();
    const made = await db()
      .select()
      .from(brands)
      .where(eq(brands.name, unknown));
    expect(made).toEqual([]);
  });

  it("names nothing when the brand's products are not this one", async () => {
    const { brand } = await brandWithProduct("Bislett Pants");
    const readId = await insertRead();

    await consume(
      readId,
      serving(pageOf(brand.name, "Repeat Merino Tech Tee")),
    );

    const read = await readRow(readId);
    expect(read.productId).toBeNull();
  });

  it("keeps the product a save named, and asks for no match", async () => {
    const { brand } = await brandWithProduct("Repeat Merino Tech Tee");
    const named = await aProduct();
    const readId = await insertRead({ productId: named });

    await consume(
      readId,
      serving(pageOf(brand.name, "Repeat Merino Tech Tee")),
    );

    expect(await readRow(readId)).toMatchObject({ productId: named });
    const logged = await db()
      .select()
      .from(productMatchDecisions)
      .where(eq(productMatchDecisions.brandId, brand.id));
    expect(logged).toEqual([]);
  });

  it("applies a read only from the page the product reads", async () => {
    const productId = await aProduct();
    const [row] = await db()
      .select({ brandId: products.brandId })
      .from(products)
      .where(eq(products.id, productId));
    const brandId = row?.brandId ?? "";
    // The brand's own page reads, so a retailer's read is not applied.
    await db().insert(brandDomains).values({
      domain: "brand.example",
      brandId,
      addedBy: "test",
      createdAt: 1,
    });
    await linkTo(productId, "https://brand.example/tee");
    await recordLinkRead(
      db(),
      { id: productId, brandId },
      "https://brand.example/tee",
      { ok: true },
    );
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
    });

    expect(await useReadOnSave(db(), await readRow(readId), productId)).toBe(
      "none",
    );
    const after = await productRow(productId);
    expect(after.type).toBeNull();
    await db()
      .delete(brandDomains)
      .where(eq(brandDomains.domain, "brand.example"));
  });
});

/**
 * A save that named its product while its link's read ran: the product's
 * source is the link, the read names the product, and nothing of the
 * product's own was asked (`enqueueEnrichment`).
 */
async function savedMidRead(read: Partial<typeof linkReads.$inferInsert> = {}) {
  const link = aLink();
  const productId = await aProduct({ sourceUrl: link });
  const readId = await insertRead({ url: link, productId, ...read });
  return { productId, readId };
}

function queueSpy() {
  return vi.spyOn(env.ENRICHMENT_QUEUE, "send").mockResolvedValue({
    metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
  });
}

describe("a read that ends with nothing for the product a save named (#2278)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks the product's own enrichment when the read fails", async () => {
    const { productId, readId } = await savedMidRead();
    const send = queueSpy();

    await consume(readId, serving("gone", 404));

    expect(await readRow(readId)).toMatchObject({ status: "failed" });
    // `pending` is the durable half: the sweep sends what a send could not.
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "enrich", productId }),
    );
  });

  it("asks it when the read lands past its deadline, and applies nothing of the read", async () => {
    const { productId, readId } = await savedMidRead({
      claimedAt: nowSeconds() - READ_DEADLINE_S,
    });
    const send = queueSpy();

    await consume(readId, serving(PAGE));

    expect(await readRow(readId)).toMatchObject({ status: "done" });
    const product = await productRow(productId);
    expect(product.extractionStatus).toBe("pending");
    expect(product.fabric).toBeNull();
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "enrich", productId }),
    );
  });

  it("asks nothing of a product the read filled inside its deadline", async () => {
    const { productId, readId } = await savedMidRead();
    const send = queueSpy();

    await consume(readId, serving(PAGE));

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "done",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("asks on a redelivery of a read that failed, for a delivery that ended before it could", async () => {
    const { productId, readId } = await savedMidRead({
      status: "failed",
      tries: 1,
    });
    const send = queueSpy();
    const fetchImpl = serving(PAGE);

    await consume(readId, fetchImpl);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("asks on a redelivery of a read that finished past its deadline", async () => {
    const { productId, readId } = await savedMidRead();
    await consume(readId, serving(PAGE));
    await db()
      .update(products)
      .set({ extractionStatus: "none" })
      .where(eq(products.id, productId));
    await db()
      .update(linkReads)
      .set({ claimedAt: nowSeconds() - READ_DEADLINE_S })
      .where(eq(linkReads.id, readId));
    const send = queueSpy();

    await consume(readId, serving(PAGE));

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("asks when a read gives up in the dead-letter queue", async () => {
    const { productId, readId } = await savedMidRead();
    const send = queueSpy();
    const message = fakeMessage("m1", { type: "read-link", readId });

    await handleEnrichmentDlqBatch(
      batchOf("dialed-enrichment-dlq", [message]),
      consumerDeps(serving(PAGE)),
      3,
    );

    expect(await readRow(readId)).toMatchObject({ status: "failed" });
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
    expect(send).toHaveBeenCalledOnce();
  });

  it("asks when the sweep gives up on a read a day old, through the sweep's own queue", async () => {
    const { productId, readId } = await savedMidRead({
      claimedAt: nowSeconds() - DAY_S - 60,
    });
    const { sent, queue } = keepingQueue();

    await redispatchStalledReads(db(), [], {
      queue,
      captureException: vi.fn(),
    });

    expect(await readRow(readId)).toMatchObject({ status: "failed" });
    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "pending",
    });
    expect(sent).toContainEqual(
      expect.objectContaining({ type: "enrich", productId }),
    );
  });

  it("asks nothing for a product whose own read failed long ago", async () => {
    // Its own retries are the sweep's and the Desk's: a paste of a dead
    // link must not fetch its product's page again (#2278).
    const { productId, readId } = await savedMidRead();
    await db()
      .update(products)
      .set({
        extractionStatus: "failed",
        createdAt: nowSeconds() - 3 * DAY_S,
      })
      .where(eq(products.id, productId));
    const send = queueSpy();

    await consume(readId, serving("gone", 404));

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "failed",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("asks before it gives a read up, so a sweep that stops part way is finished by the next", async () => {
    const claimedAt = nowSeconds() - DAY_S - 60;
    const first = await savedMidRead({ claimedAt });
    const second = await savedMidRead({ claimedAt });
    const deps = { queue: keepingQueue().queue, captureException: vi.fn() };
    // The claim of the second product fails, as a database error would.
    await env.DIALED_CORE.prepare(
      `create trigger second_claim_fails before update on products when new.id = '${second.productId}' begin select raise(abort, 'D1 stopped'); end`,
    ).run();
    await expect(redispatchStalledReads(db(), [], deps)).rejects.toThrow();
    await env.DIALED_CORE.prepare("drop trigger second_claim_fails").run();

    await redispatchStalledReads(db(), [], deps);

    for (const { productId, readId } of [first, second]) {
      expect(await readRow(readId)).toMatchObject({ status: "failed" });
      expect(await productRow(productId)).toMatchObject({
        extractionStatus: "pending",
      });
    }
  });

  it("leaves a product that was read already as it is", async () => {
    const { productId, readId } = await savedMidRead();
    await db()
      .update(products)
      .set({ extractionStatus: "done" })
      .where(eq(products.id, productId));
    const send = queueSpy();

    await consume(readId, serving("gone", 404));

    expect(await productRow(productId)).toMatchObject({
      extractionStatus: "done",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("asks nothing for a failed read no save named", async () => {
    const readId = await insertRead();
    const send = queueSpy();

    await consume(readId, serving("gone", 404));

    expect(await readRow(readId)).toMatchObject({ status: "failed" });
    expect(send).not.toHaveBeenCalled();
  });
});

/**
 * A runner's piece saved with a link under a name of their own: the
 * link's finished read names their product, and the save found the page
 * to be another product's.
 */
async function savedUnderAnotherName() {
  const { product, readId, link } = await onlyLinkApart();
  expect(await useReadOnSave(db(), await readRow(readId), product.id)).toBe(
    "apart",
  );
  return { product, readId, link };
}

describe("a link its product set aside is no catalogue hit (#2279)", () => {
  it("fills the next paste from what the page said, not the name a runner saved it under", async () => {
    const { link, readId } = await savedUnderAnotherName();

    const answer = await readProductLink(
      db(),
      link,
      newUlid(),
      pasteDeps().deps,
    );

    expect(answer).toMatchObject({ readId, state: "filled" });
    // No brand: the page named none, and the runner's product is not its.
    expect(answer.state === "filled" && answer.values).toStrictEqual({
      name: "Repeat Merino Tech Tee",
      category: "top",
      type: "tee",
      layer: "base",
      fabric: "merino",
    });
  });

  it("fills a bulk paste's draft the same way", async () => {
    const { readId } = await savedUnderAnotherName();

    const many = await startingValuesForMany(db(), [readId]);

    expect(many.get(readId)?.values.name).toBe("Repeat Merino Tech Tee");
    expect(many.get(readId)?.values.brand).toBeUndefined();
  });

  it.each([["failed"], ["pending"]] as const)(
    "still fills from the product when its page would not come, its own read %s",
    async (extractionStatus) => {
      // `read_ok` is false for a page that refuses to be fetched too, and
      // a shop that refuses us is where the product's own facts help most.
      const { product } = await brandWithProduct("Bislett Pants");
      const link = aLink();
      await linkTo(product.id, link);
      await recordLinkRead(db(), product, link, { ok: false });
      await db()
        .update(products)
        .set({ extractionStatus })
        .where(eq(products.id, product.id));
      const readId = await insertRead({
        url: link,
        status: "failed",
        productId: product.id,
      });

      const answer = await startingValuesFor(db(), readId);

      expect(answer.values.name).toBe("Bislett Pants");
    },
  );

  it("fills nothing from a product whose own read set the page aside, when the link's read found nothing", async () => {
    const { product } = await brandWithProduct("My long run pair");
    const link = aLink();
    await linkTo(product.id, link);
    await recordLinkRead(db(), product, link, { ok: false });
    await db()
      .update(products)
      .set({ extractionStatus: "done" })
      .where(eq(products.id, product.id));
    const readId = await insertRead({
      url: link,
      status: "failed",
      productId: product.id,
    });

    const answer = await startingValuesFor(db(), readId);

    expect(answer.values.name).toBeUndefined();
  });

  it("still fills from the product on a link of its own that read OK", async () => {
    const { product, otherLink, readId } = await readApart();
    await useReadOnSave(db(), await readRow(readId), product.id);
    const itsOwn = await insertRead({
      url: otherLink,
      status: "done",
      productId: product.id,
      extracted: JSON.stringify({ name: "What the page once said" }),
    });

    const answer = await startingValuesFor(db(), itsOwn);

    expect(answer.values.name).toBe("Bislett Pants");
  });

  it("sets aside each link the product did, however many", async () => {
    const { product } = await brandWithProduct("My long run pair");
    const links = [aLink(), aLink(), aLink()];
    const readIds: string[] = [];
    for (const url of links) {
      readIds.push(
        await insertRead({
          url,
          status: "done",
          productId: product.id,
          extracted: JSON.stringify({ name: `Page of ${url}` }),
        }),
      );
      await recordLinkRead(db(), product, url, { ok: false });
    }

    const many = await startingValuesForMany(db(), readIds);

    expect(readIds.map((id) => many.get(id)?.values.name)).toStrictEqual(
      links.map((url) => `Page of ${url}`),
    );
  });

  it("knows the link by its page, whatever its query or case", async () => {
    const { product } = await brandWithProduct("My long run pair");
    const page = aLink();
    await linkTo(product.id, page);
    await recordLinkRead(db(), product, page, { ok: false });
    const [row] = await db()
      .insert(linkReads)
      .values({
        id: newUlid(),
        url: `${page.replace("shop.", "www.Shop.")}/?colour=blue`,
        status: "done",
        productId: product.id,
        extracted: JSON.stringify({ name: "The page's own name" }),
        createdAt: nowSeconds(),
      })
      .returning();

    const answer = await startingValuesFor(db(), String(row?.id));

    expect(answer.values.name).toBe("The page's own name");
  });

  it("keeps a product's hit when another product set the same link aside", async () => {
    const link = aLink();
    const { product: theirs } = await brandWithProduct("My long run pair");
    await linkTo(theirs.id, link);
    await recordLinkRead(db(), theirs, link, { ok: false });
    const { product } = await brandWithProduct("Repeat Merino Tech Tee");
    const readId = await insertRead({
      url: link,
      status: "done",
      productId: product.id,
      extracted: JSON.stringify({ name: "What the page once said" }),
    });

    const answer = await startingValuesFor(db(), readId);

    expect(answer.values.name).toBe("Repeat Merino Tech Tee");
  });
});
