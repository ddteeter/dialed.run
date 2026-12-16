import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { products, wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  createOrGetBrand,
  fillPiecesSavedSince,
} from "../../src/modules/products";
import { createOrGetProduct } from "../../src/modules/products/service";

/**
 * A piece saved while its link was read takes the read's type and layer
 * where it has none (design 318, Design 390.2), and nothing else does.
 */

function db() {
  return primaryCoreDb();
}

// Read when the tests run, not while the file is collected (#1844).
const clock = { since: 0 };
beforeEach(() => {
  clock.since = nowSeconds() - 60;
});

async function aProduct(
  values: Partial<typeof products.$inferInsert> = {},
): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Shell ${newUlid()}`,
    createdBy: newUlid(),
  });
  if (Object.keys(values).length > 0) {
    await client
      .update(products)
      .set(values)
      .where(eq(products.id, product.id));
  }
  return product.id;
}

async function aPiece(
  productId: string,
  values: Partial<typeof wardrobeItems.$inferInsert> = {},
): Promise<string> {
  const id = newUlid();
  await db()
    .insert(wardrobeItems)
    .values({
      id,
      userId: newUlid(),
      category: "top",
      name: "Shell",
      productId,
      origin: "manual",
      createdAt: clock.since + 10,
      ...values,
    });
  return id;
}

async function pieceOf(id: string) {
  const [row] = await db()
    .select()
    .from(wardrobeItems)
    .where(eq(wardrobeItems.id, id));
  if (row === undefined) throw new Error("piece vanished");
  return row;
}

describe("fillPiecesSavedSince", () => {
  it("fills a piece saved since with the product's type and layer", async () => {
    const productId = await aProduct({ type: "jacket", layer: "outer" });
    const piece = await aPiece(productId);

    await fillPiecesSavedSince(db(), productId, clock.since);

    expect(await pieceOf(piece)).toMatchObject({
      type: "jacket",
      layer: "outer",
    });
  });

  it("never writes over a piece's own type or layer", async () => {
    const productId = await aProduct({ type: "jacket", layer: "outer" });
    const piece = await aPiece(productId, { type: "vest", layer: "mid" });

    await fillPiecesSavedSince(db(), productId, clock.since);

    expect(await pieceOf(piece)).toMatchObject({ type: "vest", layer: "mid" });
  });

  it("leaves a piece saved before the read began, and fills one saved as it began", async () => {
    const productId = await aProduct({ type: "jacket", layer: "outer" });
    const before = await aPiece(productId, { createdAt: clock.since - 1 });
    const atClaim = await aPiece(productId, { createdAt: clock.since });

    await fillPiecesSavedSince(db(), productId, clock.since);

    const row = await pieceOf(before);
    expect(row.type).toBeNull();
    expect(row.layer).toBeNull();
    expect(await pieceOf(atClaim)).toMatchObject({
      type: "jacket",
      layer: "outer",
    });
  });

  it("puts a type only on a piece of its category, and a layer only where one is carried", async () => {
    const productId = await aProduct({ type: "jacket", layer: "outer" });
    const socks = await aPiece(productId, { category: "socks" });
    const bottom = await aPiece(productId, { category: "bottom" });

    await fillPiecesSavedSince(db(), productId, clock.since);

    const sock = await pieceOf(socks);
    expect(sock.type).toBeNull();
    expect(sock.layer).toBeNull();
    const tights = await pieceOf(bottom);
    expect(tights.type).toBeNull();
    expect(tights.layer).toBe("outer");
  });

  it("leaves another product's pieces alone", async () => {
    const productId = await aProduct({ type: "jacket", layer: "outer" });
    const other = await aPiece(await aProduct());

    await fillPiecesSavedSince(db(), productId, clock.since);

    const row = await pieceOf(other);
    expect(row.type).toBeNull();
    expect(row.layer).toBeNull();
  });

  it("writes nothing for a product with no type or layer, or none at all", async () => {
    const productId = await aProduct();
    const piece = await aPiece(productId);

    await fillPiecesSavedSince(db(), productId, clock.since);
    await fillPiecesSavedSince(db(), newUlid(), clock.since);

    const row = await pieceOf(piece);
    expect(row.type).toBeNull();
    expect(row.layer).toBeNull();
  });
});
