import { eq, inArray } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  outfitEntries,
  outfitEntryItems,
  products,
  runs,
  wardrobeItems,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";
import {
  computeUserPerformance,
  createItem,
  deleteItem,
  getItemDetail,
  getOwnedItem,
  NotFoundError,
  retireItem,
  unretireItem,
  updateItem,
} from "../../src/modules/closet/service";
import {
  getItemDetailWithPairs,
  listItems,
} from "../../src/modules/closet/ops";
import { addFromTapList } from "../../src/modules/closet/tap-list";
import { nowSeconds } from "../../src/lib/now";

function db() {
  return primaryCoreDb();
}

/** Inserts a run + a public outfit_entry containing the given items, with
 * the given verdict, and returns the entry id. */
async function logEntry(
  userId: string,
  itemIds: string[],
  verdict: number | null,
  distanceM = 8000,
) {
  const createdAt = nowSeconds();
  const client = db();
  const runId = newUlid();
  await client.insert(runs).values({
    id: runId,
    userId,
    source: "manual",
    startedAt: createdAt,
    durationS: 2400,
    distanceM,
    title: "Test run",
  });
  const entryId = newUlid();
  await client.insert(outfitEntries).values({
    id: entryId,
    runId,
    userId,
    verdict,
    audience: "runners",
    createdAt,
  });
  for (const itemId of itemIds) {
    await client.insert(outfitEntryItems).values({ entryId, itemId });
  }
  return entryId;
}

describe("closet CRUD roundtrip", () => {
  it("creates an item, computing an estimated temp range from attributes", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Harrier",
      brand: "Tracksmith",
      layer: "mid",
      weight: "mid",
    });
    expect(item.category).toBe("top");
    expect(item.estTempLowC).not.toBeNull();
    expect(item.estTempHighC).not.toBeNull();
    expect(item.origin).toBe("manual");
    expect(item.retired).toBe(false);
  });

  it("updates an item, clearing attributes that no longer apply to the new category", async () => {
    const userId = newUlid();
    const created = await createItem(db(), userId, {
      category: "top",
      name: "Jacket",
      layer: "outer",
      weight: "light",
      windResistant: true,
    });
    const updated = await updateItem(db(), userId, created.id, {
      category: "shoes",
      name: "Trail shoe",
      waterResistant: true,
    });
    expect(updated.category).toBe("shoes");
    expect(updated.layer).toBeNull();
    expect(updated.weight).toBeNull();
    expect(updated.windResistant).toBeNull();
    expect(updated.waterResistant).toBe(true);
  });

  it("stores an explicit user-typed temp range as-is", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "accessory",
      name: "Buff",
      estTempLowC: -5,
      estTempHighC: 10,
    });
    expect(item.estTempLowC).toBe(-5);
    expect(item.estTempHighC).toBe(10);
  });
});

describe("retire, with its date", () => {
  it("stamps the date in the same write as the flag, and unretire clears both", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "accessory",
      name: "Gloves",
    });
    const before = nowSeconds();

    const retired = await retireItem(db(), userId, item.id);
    expect(retired.retired).toBe(true);
    expect(retired.retiredAt).toBeGreaterThanOrEqual(before);
    expect(retired.retiredAt).toBeLessThanOrEqual(nowSeconds());

    const back = await unretireItem(db(), userId, item.id);
    expect(back.retired).toBe(false);
    expect(back.retiredAt).toBeNull();
  });
});

describe("delete, worn or not (owner's ruling, task 122)", () => {
  it("deletes an item nobody wore", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "accessory",
      name: "Unworn cap",
    });

    await deleteItem(db(), userId, item.id);

    await expect(getOwnedItem(db(), userId, item.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("takes a worn piece out of every kit, and leaves the entries and verdicts", async () => {
    const userId = newUlid();
    const client = db();
    const cap = await createItem(client, userId, {
      category: "accessory",
      name: "Worn cap",
    });
    const shirt = await createItem(client, userId, {
      category: "top",
      name: "Shirt",
    });
    const first = await logEntry(userId, [cap.id, shirt.id], 0);
    const second = await logEntry(userId, [cap.id], -1);

    await deleteItem(client, userId, cap.id);

    await expect(getOwnedItem(client, userId, cap.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const kits = await client
      .select({
        entryId: outfitEntryItems.entryId,
        itemId: outfitEntryItems.itemId,
      })
      .from(outfitEntryItems)
      .where(inArray(outfitEntryItems.entryId, [first, second]));
    expect(kits).toStrictEqual([{ entryId: first, itemId: shirt.id }]);
    const entries = await client
      .select({ id: outfitEntries.id, verdict: outfitEntries.verdict })
      .from(outfitEntries)
      .where(inArray(outfitEntries.id, [first, second]))
      .orderBy(outfitEntries.verdict);
    expect(entries).toStrictEqual([
      { id: second, verdict: -1 },
      { id: first, verdict: 0 },
    ]);
  });

  it("touches no other runner's kit rows, even ones naming the same id", async () => {
    // Kit rows are reached through the owner's own entries. A row another
    // runner holds with this id (which a real app never writes) survives.
    const owner = newUlid();
    const other = newUlid();
    const client = db();
    const cap = await createItem(client, owner, {
      category: "accessory",
      name: "Cap",
    });
    const theirs = await logEntry(other, [cap.id], 0);

    await deleteItem(client, owner, cap.id);

    const left = await client
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, theirs));
    expect(left).toStrictEqual([{ itemId: cap.id }]);
  });
});

describe("cross-user authorization", () => {
  it("denies a different user reading or mutating the item", async () => {
    const owner = newUlid();
    const intruder = newUlid();
    const item = await createItem(db(), owner, {
      category: "top",
      name: "Private shirt",
    });

    await expect(getOwnedItem(db(), intruder, item.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      updateItem(db(), intruder, item.id, {
        category: "top",
        name: "Hijacked",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(retireItem(db(), intruder, item.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(deleteItem(db(), intruder, item.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    // Untouched by the denied calls.
    const stillOwned = await getOwnedItem(db(), owner, item.id);
    expect(stillOwned.name).toBe("Private shirt");
  });
});

describe("product-linked defaults and generic detection", () => {
  it("marks a product-linked item non-generic and a bare item generic", async () => {
    const userId = newUlid();
    const client = db();
    const brand = await createOrGetBrand(client, "Test Brand");
    const product = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Test Product",
      createdBy: userId,
    });
    const linked = await createItem(client, userId, {
      category: "top",
      name: "Test Product",
      productId: product.id,
    });
    const generic = await createItem(client, userId, {
      category: "top",
      name: "Some long sleeve",
    });

    const detailLinked = await getItemDetail(client, userId, linked.id);
    const detailGeneric = await getItemDetail(client, userId, generic.id);
    expect(detailLinked.isGeneric).toBe(false);
    expect(detailGeneric.isGeneric).toBe(true);
  });
});

describe("listItems filters and the generic nudge", () => {
  it("counts generic vs total and filters by category", async () => {
    const userId = newUlid();
    const client = db();
    await createItem(client, userId, { category: "top", name: "Top A" });
    await createItem(client, userId, { category: "bottom", name: "Bottom A" });

    const all = await listItems(client, userId);
    expect(all.totalCount).toBe(2);
    expect(all.items.filter((view) => view.isGeneric)).toHaveLength(2);

    const tops = await listItems(client, userId, { category: "top" });
    expect(tops.items).toHaveLength(1);
    expect(tops.items[0]?.item.name).toBe("Top A");
  });

  it("excludes retired items by default and includes them when asked", async () => {
    const userId = newUlid();
    const client = db();
    const item = await createItem(client, userId, {
      category: "top",
      name: "To retire",
    });
    await retireItem(client, userId, item.id);

    const excluding = await listItems(client, userId);
    expect(excluding.items).toHaveLength(0);

    const including = await listItems(client, userId, { includeRetired: true });
    expect(including.items).toHaveLength(1);
  });

  it("groups a jacket (top + outer layer) into the Outer UI group", async () => {
    const userId = newUlid();
    const client = db();
    await createItem(client, userId, {
      category: "top",
      name: "Shell",
      layer: "outer",
      weight: "light",
    });
    const listing = await listItems(client, userId);
    expect(listing.items[0]?.uiGroup).toBe("outer");
  });
});

describe("performance stats: verdicts, mileage, pairs-with", () => {
  it("computes verdict counts, dialed ratio, mileage, and top pairs", async () => {
    const userId = newUlid();
    const client = db();
    const shirt = await createItem(client, userId, {
      category: "top",
      name: "Shirt",
    });
    const shorts = await createItem(client, userId, {
      category: "bottom",
      name: "Shorts",
    });
    const rareItem = await createItem(client, userId, {
      category: "accessory",
      name: "Rarely paired",
    });

    await logEntry(userId, [shirt.id, shorts.id], 0, 5000);
    await logEntry(userId, [shirt.id, shorts.id], 0, 7000);
    await logEntry(userId, [shirt.id, shorts.id], 0, 3000);
    await logEntry(userId, [shirt.id, rareItem.id], -1, 1000);

    const performance = await computeUserPerformance(client, userId);
    const shirtStats = performance.get(shirt.id);
    expect(shirtStats?.summary.verdictCount).toBe(4);
    expect(shirtStats?.summary.dialedCount).toBe(3);
    expect(shirtStats?.summary.mileageM).toBe(16_000);
    expect(shirtStats?.buckets).toContain("most_dialed");
    expect(shirtStats?.summary.runCount).toBe(4);
    // Round 22: co-dialed only, with the count. The rarely-paired piece
    // shared one run, and that run was not dialed.
    expect(shirtStats?.pairsWith).toStrictEqual([
      { itemId: shorts.id, count: 3 },
    ]);

    // The whole detail, named: the pair resolves to the shorts' row.
    const detail = await getItemDetailWithPairs(client, userId, shirt.id);
    expect(
      detail.pairedItems.map((pair) => [pair.item.name, pair.count]),
    ).toStrictEqual([["Shorts", 3]]);
  });

  it("gives a retired piece no pairs-with slot", async () => {
    const userId = newUlid();
    const client = db();
    const shirt = await createItem(client, userId, {
      category: "top",
      name: "Shirt",
    });
    const oldShorts = await createItem(client, userId, {
      category: "bottom",
      name: "Old shorts",
    });
    const cap = await createItem(client, userId, {
      category: "headwear",
      name: "Cap",
    });
    for (let index = 0; index < 3; index += 1) {
      await logEntry(userId, [shirt.id, oldShorts.id], 0, 5000);
    }
    await logEntry(userId, [shirt.id, cap.id], 0, 5000);
    await retireItem(client, userId, oldShorts.id);

    const detail = await getItemDetailWithPairs(client, userId, shirt.id);
    expect(
      detail.pairedItems.map((pair) => [pair.item.name, pair.count]),
    ).toStrictEqual([["Cap", 1]]);
  });

  it("drops a pair whose piece is not this runner's to name", async () => {
    // Pairs come from this runner's own entries, so a missing row is one
    // that was deleted since; it drops out rather than rendering a blank.
    const userId = newUlid();
    const client = db();
    const shirt = await createItem(client, userId, {
      category: "top",
      name: "Shirt",
    });
    const shorts = await createItem(client, userId, {
      category: "bottom",
      name: "Shorts",
    });
    await logEntry(userId, [shirt.id, shorts.id], 0, 5000);
    await logEntry(userId, [shirt.id, shorts.id], 0, 5000);
    await logEntry(userId, [shirt.id, shorts.id], 0, 5000);
    await client
      .update(wardrobeItems)
      .set({ userId: newUlid() })
      .where(eq(wardrobeItems.id, shorts.id));

    const detail = await getItemDetailWithPairs(client, userId, shirt.id);
    expect(detail.performance?.pairsWith).toHaveLength(1);
    expect(detail.pairedItems).toStrictEqual([]);
  });

  it("classifies an item with verdicts but never dialed as never_worked", async () => {
    const userId = newUlid();
    const client = db();
    const item = await createItem(client, userId, {
      category: "gloves",
      name: "Wrong gloves",
    });
    await logEntry(userId, [item.id], -2);
    await logEntry(userId, [item.id], 1);

    const performance = await computeUserPerformance(client, userId);
    expect(performance.get(item.id)?.buckets).toContain("never_worked");
  });

  it("classifies an item with no verdicts as untested via the closet listing", async () => {
    const userId = newUlid();
    const client = db();
    await createItem(client, userId, { category: "socks", name: "New socks" });

    const listing = await listItems(client, userId, {
      performance: "untested",
    });
    expect(listing.items).toHaveLength(1);
  });
});

describe("tap-list", () => {
  it("creates origin='taplist' rows for the selected keys", async () => {
    const userId = newUlid();
    const created = await addFromTapList(db(), userId, {
      keys: ["tee", "shorts-5"],
      idempotencyKey: newUlid(),
    });
    expect(created).toHaveLength(2);
    for (const item of created) {
      expect(item.origin).toBe("taplist");
    }
  });

  it("skips unknown keys rather than failing the whole batch", async () => {
    const userId = newUlid();
    const created = await addFromTapList(db(), userId, {
      keys: ["beanie", "not-a-real-key"],
      idempotencyKey: newUlid(),
    });
    expect(created).toHaveLength(1);
  });

  it("creates one garment per distinct key, however many times it was sent", async () => {
    // The screen holds a `Set`, so its own submissions cannot repeat a
    // key — which is exactly why this is the server's problem: a retried
    // or hand-built payload is the one that repeats, and two identical
    // beanies in a closet is a bug the runner has to clean up by hand.
    const userId = newUlid();
    const created = await addFromTapList(db(), userId, {
      keys: ["beanie", "beanie", "tee", "beanie"],
      idempotencyKey: newUlid(),
    });

    expect(created).toHaveLength(2);
    expect(
      created.map((item) => item.name).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(["Beanie", "Short sleeve tee"]);
  });
});

describe("closet: §AH's structured colour", () => {
  it("stores the name, the hex and the visibility alongside the colourway", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Norvan Shell",
      // The colourway the runner typed, kept exactly as typed.
      color: "Obsidian",
      colorName: "black",
      colorHex: "#1f2a44",
      visibilityLevel: "hi_viz",
    });

    expect(item.color).toBe("Obsidian");
    expect(item.colorName).toBe("black");
    expect(item.colorHex).toBe("#1f2a44");
    expect(item.visibilityLevel).toBe("hi_viz");
  });

  it("nothing is parsed: a colourway alone leaves the structured name null", async () => {
    // Mapping "Obsidian" to black is the parser round 5 refused, and this
    // is what would catch someone adding one.
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Harrier",
      color: "Obsidian",
    });

    expect(item.color).toBe("Obsidian");
    expect(item.colorName).toBeNull();
    expect(item.colorHex).toBeNull();
    expect(item.visibilityLevel).toBeNull();
  });

  it("clears a colour the runner removed, rather than keeping the old one", async () => {
    // Drizzle drops an `undefined` set-value on an UPDATE, so a column
    // meant to be cleared silently keeps what it had. `orSqlNull` is what
    // stops that, and it is invisible without a test that clears.
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Norvan Shell",
      colorName: "navy",
      colorHex: "#1f2a44",
      visibilityLevel: "reflective",
    });

    const updated = await updateItem(db(), userId, item.id, {
      category: "top",
      name: "Norvan Shell",
    });

    expect(updated.colorName).toBeNull();
    expect(updated.colorHex).toBeNull();
    expect(updated.visibilityLevel).toBeNull();
  });
});

describe("closet: §AG's composition reaches garment detail", () => {
  it("quotes the linked product's label, and nothing for a generic piece", async () => {
    // Read on detail and nowhere else, so this is the only place the
    // branch that fetches it is decided.
    const userId = newUlid();
    const client = db();
    const brand = await createOrGetBrand(client, "Arc'teryx");
    const product = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Norvan Shell",
      createdBy: userId,
    });
    await client
      .update(products)
      .set({ fabricComposition: "100% nylon, GORE-TEX" })
      .where(eq(products.id, product.id));

    const linked = await createItem(client, userId, {
      category: "top",
      name: "Norvan Shell",
      productId: product.id,
    });
    const generic = await createItem(client, userId, {
      category: "top",
      name: "Green L/S Crew",
    });

    const linkedDetail = await getItemDetail(client, userId, linked.id);
    expect(linkedDetail.composition?.verbatim).toBe("100% nylon, GORE-TEX");

    // A generic piece has no product, so it has nobody's label to quote.
    const genericDetail = await getItemDetail(client, userId, generic.id);
    expect(genericDetail.composition).toBeUndefined();
  });
});
