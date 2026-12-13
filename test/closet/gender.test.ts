import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { user } from "../../src/db/schema-auth";
import { products } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { linkTypedGarments } from "../../src/modules/closet";
import {
  createItem,
  createItemWithProduct,
  getOwnedItem,
  updateItemWithProduct,
} from "../../src/modules/closet/service";
import { addAccount } from "../feed/helpers";
import { uniqueName } from "../unique-name";

/**
 * A garment's gender (design 369 §4): the runner's choice, kept on the
 * garment and given to the product its save makes or finds.
 */

function db() {
  return primaryCoreDb();
}

async function runner(isConfirmed: boolean): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, isConfirmed);
  return userId;
}

async function productOf(productId: string | null) {
  const [row] = await db()
    .select()
    .from(products)
    .where(eq(products.id, String(productId)));
  return row;
}

describe("a save's gender", () => {
  it("is kept on the garment and is the product's", async () => {
    const userId = await runner(true);
    const brand = uniqueName("Brand");
    const item = await createItemWithProduct(
      db(),
      userId,
      { category: "top", brand, name: "Rover Tee", gender: "women" },
      newUlid(),
    );
    expect(item.gender).toBe("women");
    expect(await productOf(item.productId)).toMatchObject({
      gender: "women",
      normalizedName: "rover tee",
    });
  });

  it("finds the product of its own cut, and an edit that clears the choice clears the garment's", async () => {
    const userId = await runner(true);
    const brand = uniqueName("Brand");
    const first = await createItemWithProduct(
      db(),
      userId,
      { category: "top", brand, name: "Rover Tee", gender: "men" },
      newUlid(),
    );
    const second = await createItemWithProduct(
      db(),
      userId,
      { category: "top", brand, name: "Men's Rover Tee", gender: "men" },
      newUlid(),
    );
    expect(second.productId).toBe(first.productId);
    const edited = await updateItemWithProduct(db(), userId, second.id, {
      category: "top",
      brand,
      name: "Rover Shorts",
    });
    expect(edited.gender).toBeNull();
    const product = await productOf(edited.productId);
    expect(product?.gender).toBeNull();
  });

  it("keeps the runner's choice on the garment when the old index holds a second cut to today's product", async () => {
    const userId = await runner(true);
    const brand = uniqueName("Brand");
    const men = await createItemWithProduct(
      db(),
      userId,
      { category: "top", brand, name: "Rover Tee", gender: "men" },
      newUlid(),
    );
    const kids = await createItemWithProduct(
      db(),
      userId,
      { category: "top", brand, name: "Rover Tee", gender: "kids" },
      newUlid(),
    );
    expect(kids.gender).toBe("kids");
    expect(kids.productId).toBe(men.productId);
    expect(await productOf(kids.productId)).toMatchObject({ gender: "men" });
  });
});

describe("the link a confirmation owes", () => {
  it("links a product of the garment's own gender", async () => {
    const userId = await runner(false);
    const brand = uniqueName("Brand");
    const item = await createItem(
      db(),
      userId,
      { category: "top", brand, name: "Bislett Pants", gender: "unisex" },
      "manual",
    );
    await db()
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, userId));
    await linkTypedGarments(db(), userId);
    const linked = await getOwnedItem(db(), userId, item.id);
    expect(linked.gender).toBe("unisex");
    expect(await productOf(linked.productId)).toMatchObject({
      gender: "unisex",
    });
  });
});
