import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { products, wardrobeItems } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { estimateTempRange } from "../../src/lib/contracts/thermal";
import { newUlid } from "../../src/lib/ids";
import { createItem, retireItem } from "../../src/modules/closet/service";
import { piecesOf } from "../../src/modules/closet/pieces";
import { queryCounts } from "../d1-spy";
import { makeEntry, makeRun, makeUser, resetTables } from "../feed/helpers";

/**
 * The closet's door for the Call (#1168, design 344): each current piece
 * with the group, the working range and the name the closet shows, and no
 * read of the runner's history.
 */
beforeEach(async () => {
  await resetTables();
});

function core() {
  return drizzle(env.DIALED_CORE);
}

/**
 * A product of its own, never shared with another test (`products` is not
 * reset), with a light weight its garments may lend.
 */
async function aLightProduct(userId: string): Promise<string> {
  const id = newUlid();
  await core()
    .insert(products)
    .values({
      id,
      brandId: newUlid(),
      name: `Light tee ${id}`,
      normalizedName: `light tee ${id.toLowerCase()}`,
      weight: "light",
      createdBy: userId,
      createdAt: 1_757_000_000,
    });
  return id;
}

describe("piecesOf", () => {
  it("gives each piece the closet's group, and no range where nothing gives one", async () => {
    const userId = await makeUser();
    const shell = await createItem(primaryCoreDb(), userId, {
      category: "top",
      layer: "outer",
      name: "Shell",
    });
    const shoes = await createItem(primaryCoreDb(), userId, {
      category: "shoes",
      name: "Flats",
    });

    expect(await piecesOf(core(), userId)).toStrictEqual([
      { id: shell.id, group: "outer", range: undefined, label: "Shell" },
      { id: shoes.id, group: "shoes", range: undefined, label: "Flats" },
    ]);
  });

  it("gives the range the runner set, over the tables' guess", async () => {
    const userId = await makeUser();
    const piece = await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Set by hand",
      weight: "heavy",
      estTempLowC: 1,
      estTempHighC: 9,
    });

    const [only] = await piecesOf(core(), userId);

    expect(only?.id).toBe(piece.id);
    expect(only?.range).toStrictEqual({ lowC: 1, highC: 9 });
  });

  it("gives the tables' guess for a piece with a weight and no range of its own", async () => {
    const userId = await makeUser();
    await createItem(primaryCoreDb(), userId, {
      category: "bottom",
      weight: "mid",
      name: "Mid tights",
    });

    const [only] = await piecesOf(core(), userId);

    expect(only?.range).toStrictEqual({ lowC: -2, highC: 12 });
    expect(only?.range).toStrictEqual(
      estimateTempRange({ category: "bottom", weight: "mid" }),
    );
  });

  it("reads a linked piece's weight from its product, and names it by brand and name", async () => {
    const userId = await makeUser();
    const productId = await aLightProduct(userId);
    await core().insert(wardrobeItems).values({
      id: "linked-tee",
      userId,
      category: "top",
      brand: "Brandless",
      name: "Light tee",
      productId,
      createdAt: 1_757_000_000,
    });

    expect(await piecesOf(core(), userId)).toStrictEqual([
      {
        id: "linked-tee",
        group: "tops",
        range: estimateTempRange({ category: "top", weight: "light" }),
        label: "Brandless Light tee",
      },
    ]);
  });

  it("names an unlinked piece by its name alone, as the grid does", async () => {
    const userId = await makeUser();
    await core().insert(wardrobeItems).values({
      id: "typed",
      userId,
      category: "top",
      brand: "Typed brand",
      name: "Long sleeve",
      createdAt: 1_757_000_000,
    });

    const [only] = await piecesOf(core(), userId);

    expect(only?.label).toBe("Long sleeve");
  });

  it("leaves a retired piece out", async () => {
    const userId = await makeUser();
    const kept = await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Kept",
    });
    const retired = await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Retired",
    });
    await retireItem(primaryCoreDb(), userId, retired.id);

    const pieces = await piecesOf(core(), userId);

    expect(pieces.map((piece) => piece.id)).toStrictEqual([kept.id]);
  });

  it("is the runner's own, never another's", async () => {
    const mine = await makeUser();
    const theirs = await makeUser();
    await createItem(primaryCoreDb(), theirs, {
      category: "top",
      name: "Theirs",
    });
    const own = await createItem(primaryCoreDb(), mine, {
      category: "top",
      name: "Mine",
    });

    const pieces = await piecesOf(core(), mine);

    expect(pieces.map((piece) => piece.id)).toStrictEqual([own.id]);
  });

  it("lists the pieces in the order they were added, not by id or name", async () => {
    const userId = await makeUser();
    for (const [id, name] of [
      ["c", "Bravo"],
      ["a", "Charlie"],
      ["b", "Alpha"],
    ] as const) {
      await core().insert(wardrobeItems).values({
        id,
        userId,
        category: "top",
        name,
        createdAt: 1_757_000_000,
      });
    }

    const pieces = await piecesOf(core(), userId);

    expect(pieces.map((piece) => piece.id)).toStrictEqual(["c", "a", "b"]);
  });

  it("is empty for a runner with no pieces", async () => {
    expect(await piecesOf(core(), await makeUser())).toStrictEqual([]);
  });

  it("reads the garments and the products' defaults, and never the runner's history", async () => {
    const userId = await makeUser();
    const productId = await aLightProduct(userId);
    const linked = await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Linked",
      productId,
    });
    const runId = await makeRun({ userId });
    await makeEntry({ userId, runId, verdict: 0, itemIds: [linked.id] });

    const counts = await queryCounts(async () => {
      await piecesOf(core(), userId);
    });

    expect(counts.core).toBe(2);
  });

  it("asks for no product defaults when nothing is linked", async () => {
    const userId = await makeUser();
    await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Generic",
    });

    const counts = await queryCounts(async () => {
      await piecesOf(core(), userId);
    });

    expect(counts.core).toBe(1);
  });
});
