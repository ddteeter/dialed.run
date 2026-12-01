import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { linkReads, wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { READ_DEADLINE_S } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  createItem,
  getItemDetail,
  listItems,
} from "../../src/modules/closet/service";
import { readingProductIds } from "../../src/modules/enrichment/link-reads";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

/**
 * The closet tile's [READING] (Design 390.2): a piece saved while its
 * link was still being read says so until the read is done or its two
 * minutes are up. Against a real D1.
 */

function db() {
  return primaryCoreDb();
}

async function aProduct(): Promise<string> {
  const brand = await createOrGetBrand(db(), `Reading ${newUlid()}`);
  const product = await createOrGetProduct(db(), {
    brandId: brand.id,
    name: `Tee ${newUlid()}`,
    createdBy: newUlid(),
  });
  return product.id;
}

async function aRead(
  productId: string | undefined,
  values: Partial<typeof linkReads.$inferInsert> = {},
): Promise<void> {
  const now = nowSeconds();
  await db()
    .insert(linkReads)
    .values({
      id: newUlid(),
      url: `https://shop.example.com/p/${newUlid().toLowerCase()}`,
      status: "pending",
      productId,
      claimedAt: now,
      createdAt: now,
      ...values,
    });
}

describe("readingProductIds", () => {
  it("answers the products with a pending read inside its deadline, and only those", async () => {
    const now = nowSeconds();
    const reading = await aProduct();
    const lastSecond = await aProduct();
    const pastDeadline = await aProduct();
    const done = await aProduct();
    const failed = await aProduct();
    const noRead = await aProduct();
    await aRead(reading, { claimedAt: now });
    await aRead(lastSecond, { claimedAt: now - READ_DEADLINE_S + 1 });
    await aRead(pastDeadline, { claimedAt: now - READ_DEADLINE_S });
    await aRead(done, { status: "done" });
    await aRead(failed, { status: "failed" });
    // A pending read nobody has saved yet names no product.
    await aRead(undefined);

    const answered = await readingProductIds(
      db(),
      [reading, lastSecond, pastDeadline, done, failed, noRead],
      now,
    );

    expect(answered).toStrictEqual(new Set([reading, lastSecond]));
  });

  it("asks only about the products it is given", async () => {
    const asked = await aProduct();
    const other = await aProduct();
    await aRead(asked);
    await aRead(other);

    expect([...(await readingProductIds(db(), [asked, asked]))]).toStrictEqual([
      asked,
    ]);
    expect(await readingProductIds(db(), [])).toStrictEqual(new Set());
  });

  it("reads the clock when it is not handed one", async () => {
    const stale = await aProduct();
    await aRead(stale, { claimedAt: nowSeconds() - READ_DEADLINE_S - 60 });

    expect(await readingProductIds(db(), [stale])).toStrictEqual(new Set());
  });
});

/**
A top linked to a product of its own, as a save names one.
*/
async function linkedPiece(userId: string, name: string) {
  const item = await createItem(db(), userId, { category: "top", name });
  const productId = await aProduct();
  await db()
    .update(wardrobeItems)
    .set({ productId })
    .where(eq(wardrobeItems.id, item.id));
  return { id: item.id, productId };
}

describe("the closet's views", () => {
  it("flags the piece whose link is being read, and no other", async () => {
    const userId = newUlid();
    const reading = await linkedPiece(userId, "Half zip");
    const settled = await linkedPiece(userId, "Tee");
    await createItem(db(), userId, { category: "bottom", name: "Shorts" });
    await aRead(reading.productId);
    await aRead(settled.productId, { status: "done" });

    const listing = await listItems(db(), userId);
    const flags = Object.fromEntries(
      listing.items.map((view) => [view.item.name, view.reading]),
    );

    expect(flags).toStrictEqual({
      "Half zip": true,
      Tee: false,
      Shorts: false,
    });
  });

  it("says the same on the piece's own detail", async () => {
    const userId = newUlid();
    const reading = await linkedPiece(userId, "Half zip");
    const settled = await linkedPiece(userId, "Tee");
    const generic = await createItem(db(), userId, {
      category: "bottom",
      name: "Shorts",
    });
    await aRead(reading.productId);

    const flags = await Promise.all(
      [reading.id, settled.id, generic.id].map(async (itemId) => {
        const detail = await getItemDetail(db(), userId, itemId);
        return detail.reading;
      }),
    );

    expect(flags).toStrictEqual([true, false, false]);
  });
});
