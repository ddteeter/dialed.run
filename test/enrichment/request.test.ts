import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { products } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { orSqlNull } from "../../src/lib/sql/sql-null";
import { abandonedBefore } from "../../src/modules/enrichment/abandon";
import { enrichJobSchema } from "../../src/modules/enrichment/queue-messages";
import {
  isClaimable,
  isRereadOwed,
  requestEnrichment,
  requestReread,
} from "../../src/modules/enrichment/request";
import {
  addProductLink,
  recordLinkRead,
} from "../../src/modules/products/links";
import { createOrGetBrand } from "../../src/modules/products";
import { createOrGetProduct } from "../../src/modules/products/service";

/**
 * The producing half of the reconciliation pattern: the row flips first,
 * the send is a fast path, and the flip is also the dedupe.
 */

function db() {
  return primaryCoreDb();
}

const NOW = 1_800_000_000;

async function productWith(
  overrides: Partial<typeof products.$inferInsert> = {},
): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Tee ${newUlid()}`,
    sourceUrl: "https://shop.example.com/products/tee",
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

async function statusOf(productId: string): Promise<string | undefined> {
  const [row] = await db()
    .select({ status: products.extractionStatus })
    .from(products)
    .where(eq(products.id, productId));
  return row?.status;
}

/**
The `askedAt` of the one job `send` was given.
*/
function sentAskedAt(send: {
  mock: { calls: readonly (readonly unknown[])[] };
}): number | undefined {
  return enrichJobSchema.parse(send.mock.calls[0]?.[0]).askedAt;
}

function deps() {
  return {
    queue: { send: vi.fn(() => Promise.resolve()) },
    captureException: vi.fn(),
  };
}

describe("requestEnrichment", () => {
  it("flips a fresh product to pending and sends the job", async () => {
    const id = await productWith();
    const d = deps();
    const before = Date.now();
    expect(await requestEnrichment(db(), id, d)).toBe("queued");
    const after = Date.now();
    expect(await statusOf(id)).toBe("pending");
    expect(d.queue.send).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "enrich",
        productId: id,
      }),
    );
    // When it was asked, so the consumer reads no page stored before.
    const askedAt = sentAskedAt(d.queue.send);
    expect(askedAt).toBeGreaterThanOrEqual(before);
    expect(askedAt).toBeLessThanOrEqual(after);
  });

  it("sends nothing for a product already pending — the flip is the dedupe", async () => {
    const id = await productWith({ extractionStatus: "pending" });
    const d = deps();
    expect(await requestEnrichment(db(), id, d)).toBe("skipped");
    expect(d.queue.send).not.toHaveBeenCalled();
  });

  it("sends nothing for a product already done — that is reextract's job", async () => {
    const id = await productWith({ extractionStatus: "done" });
    const d = deps();
    expect(await requestEnrichment(db(), id, d)).toBe("skipped");
    expect(await statusOf(id)).toBe("done");
    expect(d.queue.send).not.toHaveBeenCalled();
  });

  it("lets a failed product be asked for again once the sweep's day is over", async () => {
    const id = await productWith({
      extractionStatus: "failed",
      createdAt: abandonedBefore(NOW),
    });
    const d = deps();
    expect(await requestEnrichment(db(), id, d, NOW)).toBe("queued");
    expect(await statusOf(id)).toBe("pending");
    expect(d.queue.send).toHaveBeenCalledTimes(1);
  });

  it("leaves a failed product to the sweep inside its first day", async () => {
    const id = await productWith({
      extractionStatus: "failed",
      createdAt: abandonedBefore(NOW) + 1,
    });
    const d = deps();
    expect(await requestEnrichment(db(), id, d, NOW)).toBe("skipped");
    expect(await statusOf(id)).toBe("failed");
    expect(d.queue.send).not.toHaveBeenCalled();
  });

  it("asks for a never-tried product whatever its age", async () => {
    const id = await productWith({ createdAt: abandonedBefore(NOW) + 1 });
    expect(await requestEnrichment(db(), id, deps(), NOW)).toBe("queued");
  });

  it("sends nothing for a product with no URL to fetch", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
    const product = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "No link",
      createdBy: newUlid(),
    });
    const d = deps();
    expect(await requestEnrichment(client, product.id, d)).toBe("skipped");
    expect(await statusOf(product.id)).toBe("none");
    expect(d.queue.send).not.toHaveBeenCalled();
  });

  it("still reports queued when the send fails, and leaves the row pending for the sweep", async () => {
    // The row is the durable half. A failed send is reported, never thrown
    // — the garment save that asked for this must not fail — and the
    // hourly sweep sends what this could not.
    const id = await productWith();
    const d = {
      queue: { send: vi.fn(() => Promise.reject(new Error("queue down"))) },
      captureException: vi.fn(),
    };
    expect(await requestEnrichment(db(), id, d)).toBe("queued");
    expect(await statusOf(id)).toBe("pending");
    expect(d.captureException).toHaveBeenCalledWith(expect.any(Error), {
      surface: "enrichment-request",
      productId: id,
    });
  });
});

/**
The day's edge, read when a test runs, not while the file is collected (#1844).
*/
function dayOver(): number {
  return abandonedBefore(NOW);
}

describe("isClaimable", () => {
  // The rule for a row in hand must be the claim's own: each case is put
  // to both, and the two must agree.
  // Each case holds its seconds past the day's edge.
  const cases = [
    { extractionStatus: "none", pastEdge: 1, link: true },
    { extractionStatus: "none", pastEdge: 0, link: false },
    { extractionStatus: "failed", pastEdge: 0, link: true },
    { extractionStatus: "failed", pastEdge: 1, link: true },
    { extractionStatus: "pending", pastEdge: 0, link: true },
    { extractionStatus: "done", pastEdge: 0, link: true },
  ] as const;

  it.each(cases)(
    "agrees with the claim for $extractionStatus, created $pastEdge s past the day's edge, link $link",
    async ({ extractionStatus, pastEdge, link }) => {
      const createdAt = dayOver() + pastEdge;
      const id = await productWith({ extractionStatus, createdAt });
      if (!link) {
        await db()
          .update(products)
          .set({ sourceUrl: orSqlNull(undefined) })
          .where(eq(products.id, id));
      }
      const [row] = await db()
        .select()
        .from(products)
        .where(eq(products.id, id));
      if (row === undefined) throw new Error("no product");
      const isInHand = isClaimable(row, NOW);
      const claimed = await requestEnrichment(db(), id, deps(), NOW);
      expect(claimed === "queued").toBe(isInHand);
    },
  );

  it("says yes and no where the claim does", () => {
    const DAY_OVER = dayOver();
    const row = { sourceUrl: "https://a.example/p", createdAt: DAY_OVER };
    expect(isClaimable({ ...row, extractionStatus: "none" }, NOW)).toBe(true);
    expect(isClaimable({ ...row, extractionStatus: "failed" }, NOW)).toBe(true);
    expect(
      isClaimable(
        { ...row, extractionStatus: "failed", createdAt: DAY_OVER + 1 },
        NOW,
      ),
    ).toBe(false);
    expect(isClaimable({ ...row, extractionStatus: "pending" }, NOW)).toBe(
      false,
    );
  });
});

async function doneWithLink(url = "https://shop.example.com/products/tee") {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Tee ${newUlid()}`,
    sourceUrl: url,
    createdBy: newUlid(),
  });
  await client
    .update(products)
    .set({ extractionStatus: "done" })
    .where(eq(products.id, product.id));
  return { ref: { id: product.id, brandId: brand.id }, url };
}

describe("requestReread (design 364 §3)", () => {
  it("reads a done product once more while its page has no read", async () => {
    const { ref } = await doneWithLink();
    const d = deps();
    expect(await requestReread(db(), ref.id, d)).toBe("queued");
    expect(await statusOf(ref.id)).toBe("pending");
    expect(d.queue.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: "enrich", productId: ref.id }),
    );
  });

  it("sends nothing once its page has been read, OK or not", async () => {
    for (const wasOk of [true, false]) {
      const { ref, url } = await doneWithLink();
      await recordLinkRead(db(), ref, url, { ok: wasOk }, NOW);
      const d = deps();
      expect(await requestReread(db(), ref.id, d)).toBe("skipped");
      expect(await statusOf(ref.id)).toBe("done");
      expect(d.queue.send).not.toHaveBeenCalled();
    }
  });

  it("asks only about the page the product reads, not another of its links", async () => {
    const { ref, url } = await doneWithLink();
    await recordLinkRead(db(), ref, url, { ok: true }, NOW);
    await addProductLink(db(), ref, "https://other.example.com/tee", NOW);
    expect(await requestReread(db(), ref.id, deps())).toBe("skipped");
  });

  it("asks only about its own link, not another product's at the same page", async () => {
    const url = `https://shop.example.com/${newUlid()}`;
    const read = await doneWithLink(url);
    await recordLinkRead(db(), read.ref, url, { ok: true }, NOW);
    const unread = await doneWithLink(url);
    expect(await requestReread(db(), read.ref.id, deps())).toBe("skipped");
    expect(await requestReread(db(), unread.ref.id, deps())).toBe("queued");
  });

  it("is owed, asked without claiming, while a done product's page has no read", async () => {
    const { ref, url } = await doneWithLink();
    expect(await isRereadOwed(db(), ref.id)).toBe(true);
    expect(await statusOf(ref.id)).toBe("done");
    await recordLinkRead(db(), ref, url, { ok: true }, NOW);
    expect(await isRereadOwed(db(), ref.id)).toBe(false);
  });

  it("is not owed for a product that is not done, nor for another product's unread link", async () => {
    for (const status of ["none", "pending", "failed"] as const) {
      const { ref } = await doneWithLink();
      await db()
        .update(products)
        .set({ extractionStatus: status })
        .where(eq(products.id, ref.id));
      expect(await isRereadOwed(db(), ref.id)).toBe(false);
    }
    const url = `https://shop.example.com/${newUlid()}`;
    const read = await doneWithLink(url);
    await recordLinkRead(db(), read.ref, url, { ok: true }, NOW);
    await doneWithLink(url);
    expect(await isRereadOwed(db(), read.ref.id)).toBe(false);
  });

  it("leaves a product that is not done to the other requests", async () => {
    for (const status of ["none", "pending", "failed"] as const) {
      const id = await productWith({ extractionStatus: status });
      expect(await requestReread(db(), id, deps())).toBe("skipped");
      expect(await statusOf(id)).toBe(status);
    }
  });
});
