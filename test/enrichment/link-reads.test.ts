import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import {
  linkReads,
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
import { handleEnrichmentBatch } from "../../src/modules/enrichment/consume";
import { enqueueEnrichment } from "../../src/modules/enrichment/enqueue";
import {
  readProductLink,
  startingValuesFor,
  startingValuesForMany,
} from "../../src/modules/enrichment/link-reads/reads";
import { READ_DEADLINE_S } from "../../src/lib/contracts";
import { redispatchStalledReads } from "../../src/modules/enrichment/link-reads/sweep";
import type { EnrichmentMessage } from "../../src/modules/enrichment/queue-messages";
import { ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY } from "../../src/modules/enrichment/spend-limit";
import { useReadOnSave } from "../../src/modules/enrichment/link-reads/attach";
import { createOrGetBrand } from "../../src/modules/products";
import { createOrGetProduct } from "../../src/modules/products/service";
import { isDeniedOnLanding } from "../../src/modules/safety/rules";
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
  await db()
    .insert(linkReads)
    .values({
      id,
      url: aLink(),
      status: "pending",
      claimedAt: now,
      createdAt: now,
      ...values,
    });
  return id;
}

async function aProduct(
  overrides: Partial<typeof products.$inferInsert> = {},
): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Tee ${newUlid()}`,
    createdBy: newUlid(),
  });
  if (Object.keys(overrides).length > 0) {
    await client
      .update(products)
      .set(overrides)
      .where(eq(products.id, product.id));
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
function redirecting(link: string, landing: string) {
  const impl: typeof fetch = (input) =>
    Promise.resolve(
      new Request(input).url === link
        ? new Response(undefined, {
            status: 302,
            headers: { location: landing },
          })
        : new Response(PAGE),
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
    });
    const { sent, deps } = pasteDeps();

    const answer = await readProductLink(db(), link, newUlid(), deps);

    expect(answer).toStrictEqual({ readId, state: "pending", values: {} });
    expect(sent).toStrictEqual([{ type: "read-link", readId }]);
    const row = await readRow(readId);
    expect(row.status).toBe("pending");
    expect(row.tries).toBeNull();
    // The page it failed on is fetched again, not read back.
    expect(row.snapshotR2Key).toBeNull();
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
        .set({ snapshotR2Key: "link-reads/theirs.html" })
        .where(eq(linkReads.id, readId));
      return MODEL_ANSWER;
    });

    await consume(readId, serving(PAGE), deps);

    const row = await readRow(readId);
    expect(row.status).toBe("done");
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
    expect(product.extractionStatus).toBe("none");
  });
});

describe("a save with a link that was read first", () => {
  it("applies a finished read to the named product, and queues nothing", async () => {
    const link = aLink();
    const readId = await insertRead({
      url: link,
      status: "done",
      rung: "llm",
      extracted: JSON.stringify(MODEL_ANSWER),
    });
    const productId = await aProduct({ sourceUrl: link });
    const product = await productRow(productId);

    expect(
      await enqueueEnrichment(db(), product, newUlid(), vi.fn(), link),
    ).toBe("skipped");

    expect(await productRow(productId)).toMatchObject({
      type: "tee",
      layer: "base",
      extractionStatus: "done",
    });
    expect(await readRow(readId)).toMatchObject({ productId });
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
  });

  it("applies a finished read once, however often the save is replayed", async () => {
    const link = aLink();
    await insertRead({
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
  });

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
});
