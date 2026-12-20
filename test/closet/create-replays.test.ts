import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { brands, wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { garmentSchema } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  answeredBy,
  createItem,
  createItemWithProduct,
  deleteItem,
} from "../../src/modules/closet/service";
import { listItems } from "../../src/modules/closet/ops";
import { addFromTapList } from "../../src/modules/closet/tap-list";
import { beforeNextWriteBatch } from "../before-write-batch";
import { addAccount, keyRowsOf } from "../feed/helpers";
import { uniqueName } from "../unique-name";

/**
 * A piece's create keeps its key in a row of its own that outlives the
 * piece (#1409, design 325): a late copy of Add after the piece's Delete
 * makes nothing, and is refused, since the page it came from is out of
 * date.
 */

function db() {
  return primaryCoreDb();
}

afterEach(() => {
  vi.restoreAllMocks();
});

async function runner(): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, true);
  return userId;
}

const shirt = garmentSchema.parse({ category: "top", name: "Plain tee" });

async function piecesOf(userId: string) {
  return db()
    .select({ id: wardrobeItems.id })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.userId, userId));
}

describe("createItem's key", () => {
  it("writes the key's row, of kind garment, naming the piece", async () => {
    const userId = await runner();
    const key = newUlid();

    const made = await createItem(db(), userId, shirt, "manual", key);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "garment", key, targetId: made.id },
    ]);
  });

  it("refuses a late copy after the piece's Delete, and makes nothing", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createItem(db(), userId, shirt, "manual", key);
    await deleteItem(db(), userId, made.id);

    await expect(
      createItem(db(), userId, shirt, "manual", key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await piecesOf(userId)).toStrictEqual([]);
  });

  it("answers a key a piece made before the deploy, on the piece alone, and keeps it past the Delete", async () => {
    // A create the Worker before this one took: its key is only on the row.
    const userId = await runner();
    const key = newUlid();
    const id = newUlid();
    await db().insert(wardrobeItems).values({
      id,
      userId,
      category: "top",
      name: "Old tee",
      idempotencyKey: key,
      createdAt: nowSeconds(),
    });

    const answered = await createItem(db(), userId, shirt, "manual", key);
    expect(answered.id).toBe(id);
    expect(await piecesOf(userId)).toStrictEqual([{ id }]);

    await deleteItem(db(), userId, id);
    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "garment", key, targetId: id },
    ]);
    await expect(
      createItem(db(), userId, shirt, "manual", key),
    ).rejects.toStrictEqual(changedSinceLoaded());
    expect(await piecesOf(userId)).toStrictEqual([]);
  });

  it("answers with the twin's piece when a copy of the press made it while this one's batch waited", async () => {
    const userId = await runner();
    const key = newUlid();
    let twin: string | undefined;
    const window = beforeNextWriteBatch(async () => {
      const made = await createItem(db(), userId, shirt, "manual", key);
      twin = made.id;
    });

    const answered = await createItem(db(), userId, shirt, "manual", key);

    expect(window.fired()).toBe(true);
    expect(answered.id).toBe(twin);
    expect(await piecesOf(userId)).toStrictEqual([{ id: twin }]);
  });

  it("keeps a key to its runner and to its kind", async () => {
    const userId = await runner();
    const other = await runner();
    const key = newUlid();

    const mine = await createItem(db(), userId, shirt, "manual", key);
    const theirs = await createItem(db(), other, shirt, "manual", key);

    expect(theirs.id).not.toBe(mine.id);
    expect(theirs.userId).toBe(other);
  });
});

async function brandsNamed(name: string) {
  return db()
    .select({ id: brands.id })
    .from(brands)
    .where(eq(brands.name, name));
}

describe("an Add as the server function makes it", () => {
  it("resolves no shared product for a late copy after the piece's Delete", async () => {
    // The first Add, unconfirmed, made no shared rows; confirmed since, a
    // late copy must not make them for a piece that is gone.
    const userId = await runner();
    const key = newUlid();
    const brand = uniqueName("Brand");
    const named = garmentSchema.parse({
      category: "top",
      name: "Rover",
      brand,
    });
    const made = await createItem(db(), userId, shirt, "manual", key);
    await deleteItem(db(), userId, made.id);

    await expect(
      createItemWithProduct(db(), userId, named, key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await brandsNamed(brand)).toStrictEqual([]);
  });

  it("answers a repeat with the piece the first made, and makes a new one with its product", async () => {
    const userId = await runner();
    const key = newUlid();
    const brand = uniqueName("Brand");
    const named = garmentSchema.parse({
      category: "top",
      name: "Rover",
      brand,
    });

    const first = await createItemWithProduct(db(), userId, named, key);
    const again = await createItemWithProduct(db(), userId, named, key);

    expect(first.productId).not.toBeNull();
    expect(first.origin).toBe("manual");
    expect(again).toStrictEqual(first);
    expect(await brandsNamed(brand)).toHaveLength(1);
  });

  it("refuses a key whose row is gone by the time it is read, as a piece gone since", async () => {
    const userId = await runner();

    await expect(answeredBy(db(), userId, undefined)).rejects.toStrictEqual(
      changedSinceLoaded(),
    );
  });

  it("asks for no product on a repeat, whatever it carries", async () => {
    const userId = await runner();
    const key = newUlid();
    const first = await createItemWithProduct(db(), userId, shirt, key);
    const brand = uniqueName("Brand");
    const other = garmentSchema.parse({
      category: "top",
      name: "Rover",
      brand,
    });

    const again = await createItemWithProduct(db(), userId, other, key);

    expect(again).toStrictEqual(first);
    expect(await brandsNamed(brand)).toStrictEqual([]);
  });
});

describe("the tap list's key", () => {
  it("makes each tapped piece once, and a repeat answers the same pieces", async () => {
    const userId = await runner();
    const press = {
      keys: ["merino-base", "tights"],
      idempotencyKey: newUlid(),
    };

    const first = await addFromTapList(db(), userId, press);
    const again = await addFromTapList(db(), userId, press);

    expect(again.map((piece) => piece.id)).toStrictEqual(
      first.map((piece) => piece.id),
    );
    expect(await piecesOf(userId)).toHaveLength(2);
    const keyRows = await keyRowsOf(userId);
    expect(
      keyRows.map((row) => row.key).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual([
      `${press.idempotencyKey}:merino-base`,
      `${press.idempotencyKey}:tights`,
    ]);
  });

  it("lists the tapped pieces in the order they were added, whatever their keys", async () => {
    // The keys end in the tap list's slug, so an index on them reads the
    // pieces alphabetically; the closet and P2.5's offer read them as added.
    const userId = await runner();
    await addFromTapList(db(), userId, {
      keys: ["merino-base", "tights", "beanie"],
      idempotencyKey: newUlid(),
    });

    const listing = await listItems(db(), userId);

    expect(listing.items.map((view) => view.item.name)).toStrictEqual([
      "Merino base layer",
      "Running tights",
      "Beanie",
    ]);
  });

  it("refuses a late copy after a tapped piece's Delete, and adds nothing back", async () => {
    const userId = await runner();
    const press = { keys: ["merino-base"], idempotencyKey: newUlid() };
    const [made] = await addFromTapList(db(), userId, press);
    if (made === undefined) throw new Error("the tap list made nothing");
    await deleteItem(db(), userId, made.id);

    await expect(addFromTapList(db(), userId, press)).rejects.toStrictEqual(
      changedSinceLoaded(),
    );
    expect(await piecesOf(userId)).toStrictEqual([]);
  });
});
