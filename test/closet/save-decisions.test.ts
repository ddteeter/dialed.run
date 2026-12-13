import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  brands,
  closetDrafts,
  productMatchDecisions,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { Garment } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { linkTypedGarments, nameItem } from "../../src/modules/closet";
import { addDraft } from "../../src/modules/closet/drafts/service";
import {
  createItem,
  createItemWithProduct,
  updateItemWithProduct,
  withResolvedProduct,
} from "../../src/modules/closet/service";
import { addFromTapList } from "../../src/modules/closet/tap-list";
import { addAccount } from "../feed/helpers";
import { uniqueName } from "../unique-name";

/**
 * A save logs one match decision (design 364 §7): an edit's is filed
 * under its runner and garment, a create's under its runner and
 * idempotency key, as the SHA-256 of those parts in hex.
 */

function db() {
  return primaryCoreDb();
}

async function runner(isConfirmed = true): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, isConfirmed);
  return userId;
}

/**
A garment naming a brand no other test names, so its decisions are its own.
*/
function namedGarment(): Garment & { brand: string } {
  return {
    category: "top",
    name: uniqueName("Tee"),
    brand: uniqueName("Brand"),
  };
}

/**
The ids of the decisions logged under a brand, by its typed name.
*/
async function decisionIdsFor(brandName: string): Promise<string[]> {
  const rows = await db()
    .select({ id: productMatchDecisions.id })
    .from(productMatchDecisions)
    .innerJoin(brands, eq(brands.id, productMatchDecisions.brandId))
    .where(eq(brands.name, brandName));
  return rows.map((row) => row.id);
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
A garment saved with no product, for an edit to link.
*/
async function unlinkedGarment(userId: string): Promise<string> {
  const item = await createItem(db(), userId, {
    category: "top",
    name: uniqueName("Plain"),
  });
  return item.id;
}

describe("a create logs one decision for its idempotency key", () => {
  it("files a create's decision under a hash of the runner and the key", async () => {
    const userId = await runner();
    const key = newUlid();
    const garment = namedGarment();

    await createItemWithProduct(db(), userId, garment, key);

    const ids = await decisionIdsFor(garment.brand);
    expect(ids).toStrictEqual([
      await sha256Hex(`save-create:${userId}:${key}`),
    ]);
    expect(ids[0]).not.toContain(userId);
  });

  it("logs one decision for two identical saves with one idempotency key", async () => {
    const userId = await runner();
    const save = { idempotencyKey: newUlid() };
    const garment = namedGarment();

    await withResolvedProduct(db(), garment, userId, save);
    await withResolvedProduct(db(), garment, userId, save);

    expect(await decisionIdsFor(garment.brand)).toHaveLength(1);
  });

  it("files a draft's add under a hash of the runner and the draft's id", async () => {
    const userId = await runner();
    const draftId = newUlid();
    await db()
      .insert(closetDrafts)
      .values({
        id: draftId,
        userId,
        url: `https://shop.example/${draftId}`,
        createdAt: nowSeconds(),
      });
    const garment = namedGarment();

    await addDraft(db(), userId, draftId, garment);

    expect(await decisionIdsFor(garment.brand)).toStrictEqual([
      await sha256Hex(`save-create:${userId}:${draftId}`),
    ]);
  });
});

describe("an edit logs one decision for its garment", () => {
  it("files an edit's decision under a hash of the runner and the garment", async () => {
    const userId = await runner();
    const itemId = await unlinkedGarment(userId);
    const garment = namedGarment();

    await updateItemWithProduct(db(), userId, itemId, garment);

    const ids = await decisionIdsFor(garment.brand);
    expect(ids).toStrictEqual([
      await sha256Hex(`save-edit:${userId}:${itemId}`),
    ]);
    expect(ids[0]).not.toContain(userId);
  });

  it("logs one decision for two edits of one garment", async () => {
    const userId = await runner();
    const itemId = await unlinkedGarment(userId);
    const garment = namedGarment();

    await updateItemWithProduct(db(), userId, itemId, garment);
    await updateItemWithProduct(db(), userId, itemId, {
      ...garment,
      color: "blue",
    });

    expect(await decisionIdsFor(garment.brand)).toHaveLength(1);
  });

  it("logs two decisions for edits of two garments", async () => {
    const userId = await runner();
    const first = await unlinkedGarment(userId);
    const second = await unlinkedGarment(userId);
    const garment = namedGarment();

    await updateItemWithProduct(db(), userId, first, garment);
    await updateItemWithProduct(db(), userId, second, garment);

    expect(await decisionIdsFor(garment.brand)).toHaveLength(2);
  });

  it("files a naming's decision under a hash of the runner and the garment", async () => {
    const userId = await runner();
    const [row] = await addFromTapList(db(), userId, {
      keys: ["merino-base"],
      idempotencyKey: newUlid(),
    });
    if (row === undefined) throw new Error("the tap list made nothing");
    const brand = uniqueName("Brand");

    await nameItem(db(), userId, row.id, {
      brand,
      model: uniqueName("Model"),
    });

    expect(await decisionIdsFor(brand)).toStrictEqual([
      await sha256Hex(`save-edit:${userId}:${row.id}`),
    ]);
  });

  it("files a confirmation's link under a hash of the runner and the garment", async () => {
    const userId = await runner(false);
    const garment = namedGarment();
    const item = await createItem(db(), userId, garment);
    await db()
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, userId));

    await linkTypedGarments(db(), userId);

    expect(await decisionIdsFor(garment.brand)).toStrictEqual([
      await sha256Hex(`save-edit:${userId}:${item.id}`),
    ]);
  });
});
