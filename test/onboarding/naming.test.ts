import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nameItem } from "../../src/modules/closet";
import { getOwnedItem } from "../../src/modules/closet/service";
import { addFromTapList } from "../../src/modules/closet/tap-list";
import {
  namedResult,
  namingOffer,
  namingSuggestions,
} from "../../src/modules/onboarding/naming";
import {
  brandPrefixInput,
  nameGarmentInput,
  nameIdentityInput,
} from "../../src/modules/onboarding/inputs";
import { addAccount, resetTables } from "../feed/helpers";
import { beforeNextWrite } from "../before-write-batch";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { GARMENT_BRAND_MAX, GARMENT_NAME_MAX } from "../../src/lib/contracts";
import { uniqueName } from "../unique-name";
import { brands, wardrobeItems } from "../../src/db/schema-core";
import { eq } from "drizzle-orm";

function coreDb() {
  return primaryCoreDb();
}

/**
 * Screen P2.5 (design §AC), against the closet a tap list actually makes.
 *
 * Seeded through `addFromTapList` rather than by inserting rows, because
 * the premise of the screen is "everything O3 created is generic" — and a
 * hand-built fixture could be generic when the real write path is not.
 */
async function seededCloset(keys: string[]) {
  const userId = newUlid();
  await addFromTapList(coreDb(), userId, { keys, idempotencyKey: newUlid() });
  return userId;
}

/**
Whatever P2.5 would offer this runner first — closet order, so the first
key seeded.
*/
async function firstOffer(userId: string) {
  const offer = await namingOffer(coreDb(), userId);
  const [row] = offer.items;
  return row;
}

async function shownOffer() {
  const userId = await seededCloset(["merino-base"]);
  const row = await firstOffer(userId);
  if (row === undefined) throw new Error("nothing offered");
  return { userId, itemId: row.itemId, shown: row.shown };
}

/**
A brand nobody else could have typed. `brands` and `products` are shared
catalogues, seeded with a curated list and deliberately not cleared by
`resetTables` — they are the vocabulary every account writes into, not one
account's data. The first version of these tests asserted against
"Patagonia" and "Smartwool" and failed on both: one is in the seed list,
the other had been created by a test above.
*/
function uniqueBrand() {
  return uniqueName("Brand");
}

/**
Whether the shared catalogue holds a brand of this name.
*/
async function hasBrandNamed(name: string): Promise<boolean> {
  const rows = await coreDb()
    .select({ id: brands.id })
    .from(brands)
    .where(eq(brands.name, name));
  return rows.length > 0;
}

/**
Another tab's change to the piece, as it lands in the row.
*/
async function changedElsewhere(
  itemId: string,
  values: Partial<Pick<typeof wardrobeItems.$inferInsert, "brand" | "name">>,
) {
  await coreDb()
    .update(wardrobeItems)
    .set(values)
    .where(eq(wardrobeItems.id, itemId));
}

beforeEach(async () => {
  await resetTables();
});

// `beforeNextWrite` spies on the binding; each test starts clean.
afterEach(() => {
  vi.restoreAllMocks();
});

/**
A tap-list piece's brand, as the row stores it: none.
*/
const NOTHING = z.null().parse(JSON.parse("null"));

describe("namingOffer", () => {
  it("offers every generic piece, never a chosen few", async () => {
    // Design §AC rule 01, the same doctrine as §AA's one list: the order
    // carries the suggestion and nothing is filtered out. A screen that
    // picked three would be claiming to know a stranger's favourites.
    const userId = await seededCloset(["tights", "beanie", "tee", "socks"]);

    const offer = await namingOffer(coreDb(), userId);

    expect(offer.items).toHaveLength(4);
    expect(offer.totalCount).toBe(4);
  });

  it("says what each piece is, in the Z language", async () => {
    const userId = await seededCloset(["beanie"]);

    const offer = await namingOffer(coreDb(), userId);

    expect(offer.items[0]).toMatchObject({
      label: "Beanie",
      subtitle: ["Headwear", "Generic"],
    });
  });

  it("drops a piece once it has been named", async () => {
    // P2.5 runs once, right after O3, so in practice everything is
    // generic — but a named row must not come back asking again. The
    // closet nudge is the follow-up, not this screen (rule 06).
    const userId = await seededCloset(["tights", "beanie"]);
    const before = await namingOffer(coreDb(), userId);
    const beanie = before.items.find((row) => row.label === "Beanie");

    await nameItem(coreDb(), userId, beanie?.itemId ?? "", {
      brand: "Smartwool",
      model: "Merino 250 Cuffed Beanie",
    });
    const after = await namingOffer(coreDb(), userId);

    expect(after.items.map((row) => row.label)).toEqual(["Running tights"]);
    // The denominator is the whole closet, so the counter reads "1 of 2".
    expect(after.totalCount).toBe(2);
  });

  it("is empty for a runner who skipped the tap list", async () => {
    // Reachable: O3 is skippable. An empty offer is what lets the route
    // send them straight on rather than showing a screen with no rows.
    const offer = await namingOffer(coreDb(), newUlid());

    expect(offer.items).toEqual([]);
    expect(offer.totalCount).toBe(0);
  });
});

describe("nameItem", () => {
  it("links a product and keeps the row", async () => {
    // Design §AC rule 05: naming links a record, it never replaces one.
    // The id surviving is what keeps every verdict and wear count attached.
    const userId = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), userId);
    const [row] = offer.items;

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model: "Intraknit 200",
    });

    expect(named.id).toBe(row?.itemId);
    expect(named.brand).toBe("Smartwool");
    expect(named.name).toBe("Intraknit 200");
    expect(named.productId).not.toBeNull();
  });

  it("flips origin off the tap list, because a person said what it is", async () => {
    const userId = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), userId);
    const [row] = offer.items;
    const before = await getOwnedItem(coreDb(), userId, row?.itemId ?? "");
    expect(before.origin).toBe("taplist");

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model: "Intraknit 200",
    });

    expect(named.origin).toBe("manual");
  });

  it("takes a brand alone, and links no product for it", async () => {
    // Rule 04. A runner who knows it is a Smartwool and not which one gets
    // the brand — resolving a product from a blank model would invent a
    // canonical row named after nothing, and products are shared.
    const userId = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), userId);
    const [row] = offer.items;

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
    });

    expect(named.brand).toBe("Smartwool");
    expect(named.productId).toBeNull();
    // The tap list's own words survive: there is no model to replace them.
    expect(named.name).toBe("Merino base layer");
    // And this branch flips origin as surely as the model branch does — a
    // person said what it is, so it is no longer the tap list's guess.
    // Asserted here because the branch writes its own `origin`, and the
    // model path's test cannot reach this one.
    expect(named.origin).toBe("manual");
  });

  it("treats a blank model as no model", async () => {
    // The form sends "" for an untouched optional field, and "  " for one
    // someone tabbed through. Neither is a product name.
    const userId = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), userId);
    const [row] = offer.items;

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model: " ".repeat(3),
    });

    expect(named.productId).toBeNull();
  });

  it("stays on offer when only the brand is known", async () => {
    // Rule 04's second half: brand-only is a partial answer, so the row is
    // still generic and still listed.
    const userId = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), userId);
    const [row] = offer.items;

    await nameItem(coreDb(), userId, row?.itemId ?? "", { brand: "Smartwool" });

    const afterOffer = await namingOffer(coreDb(), userId);
    expect(afterOffer.items).toHaveLength(1);
  });

  it("refuses a garment that is not yours", async () => {
    const owner = await seededCloset(["merino-base"]);
    const offer = await namingOffer(coreDb(), owner);
    const [row] = offer.items;

    await expect(
      nameItem(coreDb(), newUlid(), row?.itemId ?? "", { brand: "Smartwool" }),
    ).rejects.toThrow();
  });
});

describe("nameItem, held to the name shown (#1407, design 325)", () => {
  it("names the piece while it reads as the page showed it", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const brand = uniqueBrand();

    const named = await nameItem(
      coreDb(),
      userId,
      itemId,
      { brand, model: "Intraknit 200" },
      shown,
    );

    expect([named.brand, named.name]).toStrictEqual([brand, "Intraknit 200"]);
  });

  it("answers a repeat whose naming landed with the piece, as typed or as the catalogue spells it", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const brand = uniqueBrand();
    const first = await nameItem(coreDb(), userId, itemId, { brand }, shown);

    const again = await nameItem(
      coreDb(),
      userId,
      itemId,
      { brand: ` ${brand.toUpperCase()} ` },
      shown,
    );

    expect(again).toStrictEqual(first);
  });

  it("refuses a late copy after a rename, and names nothing back", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const later = await nameItem(
      coreDb(),
      userId,
      itemId,
      { brand: uniqueBrand(), model: "Classic 150" },
      shown,
    );

    await expect(
      nameItem(
        coreDb(),
        userId,
        itemId,
        { brand: uniqueBrand(), model: "Intraknit 200" },
        shown,
      ),
    ).rejects.toStrictEqual(changedSinceLoaded());
    expect(await getOwnedItem(coreDb(), userId, itemId)).toStrictEqual(later);
  });

  it("answers a repeat of a naming with a model, once it landed", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const identity = { brand: uniqueBrand(), model: "Intraknit 200" };
    const first = await nameItem(coreDb(), userId, itemId, identity, shown);

    const again = await nameItem(coreDb(), userId, itemId, identity, shown);

    expect(again).toStrictEqual(first);
  });

  it.each([
    ["its brand", { brand: "Elsewhere" }],
    ["its name", { name: "Wool tee" }],
  ] as const)(
    "refuses a press after another tab changed %s, before it makes any shared row",
    async (_what, change) => {
      const { userId, itemId, shown } = await shownOffer();
      await changedElsewhere(itemId, change);
      const brand = uniqueBrand();

      await expect(
        nameItem(
          coreDb(),
          userId,
          itemId,
          { brand, model: "Intraknit 200" },
          shown,
        ),
      ).rejects.toStrictEqual(changedSinceLoaded());

      expect(await hasBrandNamed(brand)).toBe(false);
    },
  );

  it("refuses a late copy after a rename to another model of the same brand", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const brand = uniqueBrand();
    await nameItem(
      coreDb(),
      userId,
      itemId,
      { brand, model: "Classic 150" },
      shown,
    );

    await expect(
      nameItem(
        coreDb(),
        userId,
        itemId,
        { brand, model: "Intraknit 200" },
        shown,
      ),
    ).rejects.toStrictEqual(changedSinceLoaded());
  });

  it("refuses a press whose brand another tab cleared since", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const brand = uniqueBrand();
    const named = await nameItem(coreDb(), userId, itemId, { brand }, shown);
    const shownNow = { brand: named.brand, name: named.name };
    await changedElsewhere(itemId, { brand: NOTHING });

    await expect(
      nameItem(
        coreDb(),
        userId,
        itemId,
        { brand, model: "Intraknit 200" },
        shownNow,
      ),
    ).rejects.toStrictEqual(changedSinceLoaded());
  });

  it("refuses when a rename lands while it is on its way, and writes nothing", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const window = beforeNextWrite(() =>
      nameItem(coreDb(), userId, itemId, { brand: "Renamed" }),
    );

    await expect(
      nameItem(coreDb(), userId, itemId, { brand: uniqueBrand() }, shown),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(window.fired()).toBe(true);
    const row = await getOwnedItem(coreDb(), userId, itemId);
    expect(row.brand).toBe("Renamed");
  });

  it("answers the piece when a copy of the same press lands while it is on its way", async () => {
    const { userId, itemId, shown } = await shownOffer();
    const brand = uniqueBrand();
    const window = beforeNextWrite(() =>
      nameItem(coreDb(), userId, itemId, { brand }),
    );

    const named = await nameItem(coreDb(), userId, itemId, { brand }, shown);

    expect(window.fired()).toBe(true);
    expect(named.brand).toBe(brand);
  });
});

describe("namedResult", () => {
  it("states the identity a linked piece gained", async () => {
    const userId = await seededCloset(["merino-base"]);
    const row = await firstOffer(userId);
    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model: "Intraknit 200",
    });

    expect(namedResult(named)).toEqual({
      label: "Smartwool Intraknit 200",
      subtitle: ["Top", "Matched"],
      isNamed: true,
      // What its next naming is held to (#1407).
      shown: { brand: "Smartwool", name: "Intraknit 200" },
    });
  });

  it("says what a brand-only row now knows, and that it is unfinished", async () => {
    // Design rule 04. `isNamed: false` is what keeps it on offer and out
    // of the counter.
    const userId = await seededCloset(["merino-base"]);
    const row = await firstOffer(userId);
    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
    });

    expect(namedResult(named)).toEqual({
      label: "Merino base layer",
      subtitle: ["Smartwool", "No model"],
      isNamed: false,
      shown: { brand: "Smartwool", name: "Merino base layer" },
    });
  });

  it("tells the runner none of the three things it cannot know", async () => {
    // R-54: type comes from lane 107, an owner count has no read, and
    // tagged runs need O4. This is the one screen design says has to be
    // believed, so nothing here may imply any of them.
    const userId = await seededCloset(["merino-base"]);
    const row = await firstOffer(userId);
    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model: "Intraknit 200",
    });

    const result = namedResult(named);

    expect(`${result.label} ${result.subtitle.join(" ")}`).not.toMatch(
      /runners|filter|tagged/i,
    );
  });
});

describe("namedResult on a row nobody has named", () => {
  it("says exactly what the offer list says", async () => {
    // The same sentence in both places, from one function: a row has to
    // read identically wherever it appears.
    const userId = await seededCloset(["beanie"]);
    const offered = await firstOffer(userId);
    const row = await getOwnedItem(coreDb(), userId, offered?.itemId ?? "");

    expect(namedResult(row)).toEqual({
      label: "Beanie",
      subtitle: offered?.subtitle,
      isNamed: false,
      shown: offered?.shown,
    });
    expect(offered?.shown).toStrictEqual({ brand: NOTHING, name: "Beanie" });
    expect(offered?.subtitle).toStrictEqual(["Headwear", "Generic"]);
  });

  it("says a brand-only row's brand on the offer list, as its answer did (#1509)", async () => {
    // Rule 04: still offered, and still "SMARTWOOL · NO MODEL" when the
    // page loads again, not back to "TOP · GENERIC".
    const userId = await seededCloset(["merino-base"]);
    const first = await firstOffer(userId);
    const named = await nameItem(coreDb(), userId, first?.itemId ?? "", {
      brand: "Smartwool",
    });
    const offered = await firstOffer(userId);
    expect(offered?.subtitle).toStrictEqual(["Smartwool", "No model"]);
    expect(offered?.label).toBe(namedResult(named).label);
  });
});

/**
A tap-list closet whose runner has an account, not confirmed yet.
*/
async function unconfirmedCloset(keys: string[]) {
  const userId = await seededCloset(keys);
  await addAccount(userId, false);
  return userId;
}

describe("naming before the address is confirmed (design 133, D-113 Q1)", () => {
  it("reads a named model as named, though nothing shared is linked yet", async () => {
    const userId = await unconfirmedCloset(["merino-base"]);
    const row = await firstOffer(userId);
    const model = uniqueName("Model");

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
      model,
    });

    expect(named.productId).toBeNull();
    expect(namedResult(named)).toStrictEqual({
      label: `Smartwool ${model}`,
      subtitle: ["Top", "Matched"],
      isNamed: true,
      shown: { brand: "Smartwool", name: model },
    });
    // And it leaves the offer, as a linked row would.
    const offer = await namingOffer(coreDb(), userId);
    expect(offer.items).toStrictEqual([]);
  });

  it("reads a linked row as named whatever its name", async () => {
    // A product named like the tap list's row is still a product: only an
    // unlinked row is asked whether its name is the tap list's.
    const userId = await seededCloset(["merino-base"]);
    const row = await firstOffer(userId);
    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: uniqueName("Linked"),
      model: "Merino base layer",
    });

    expect(named.productId).not.toBeNull();
    expect(namedResult(named).isNamed).toBe(true);
  });

  it("still reads a brand alone as unfinished, and keeps it on offer", async () => {
    const userId = await unconfirmedCloset(["merino-base"]);
    const row = await firstOffer(userId);

    const named = await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand: "Smartwool",
    });

    expect(namedResult(named)).toStrictEqual({
      label: "Merino base layer",
      subtitle: ["Smartwool", "No model"],
      isNamed: false,
      shown: { brand: "Smartwool", name: "Merino base layer" },
    });
    expect(await firstOffer(userId)).toMatchObject({ itemId: row?.itemId });
  });
});

describe("namingSuggestions", () => {
  it("offers brands by prefix and that brand's products", async () => {
    const brand = uniqueBrand();
    const userId = await seededCloset(["merino-base"]);
    const row = await firstOffer(userId);
    await nameItem(coreDb(), userId, row?.itemId ?? "", {
      brand,
      model: "Intraknit 200",
    });

    // A partial brand matches brands and *not* products: there is no brand
    // yet to have products, which is why `productsForBrand` takes a
    // complete name where `searchBrands` takes a prefix. The chips appear
    // when the brand does.
    // All but the last four digits: still a partial name, and long enough
    // that no other brand the suite makes shares it. `slice(0, 8)` kept
    // only three digits of the random number, which other brands shared
    // now and then (#1514).
    const partial = brand.slice(0, -4);
    expect(await namingSuggestions(coreDb(), partial)).toEqual({
      brands: [brand],
      models: [],
    });
    expect(await namingSuggestions(coreDb(), brand)).toEqual({
      brands: [brand],
      models: ["Intraknit 200"],
    });
  });

  it("offers nothing for a brand nobody has typed yet", async () => {
    expect(await namingSuggestions(coreDb(), uniqueBrand())).toEqual({
      brands: [],
      models: [],
    });
  });

  it("creates no brand while someone is still typing", async () => {
    // A lookup that created a row per keystroke would fill the shared
    // vocabulary with fragments — "B", "Br", "Bra".
    const typing = uniqueBrand();
    await namingSuggestions(coreDb(), typing);

    expect(await namingSuggestions(coreDb(), typing)).toEqual({
      brands: [],
      models: [],
    });
  });
});

describe("the naming schemas", () => {
  it("asks for a brand in words that match the screen's own caption", () => {
    const failed = nameIdentityInput.safeParse({ brand: "" });

    expect(failed.success).toBe(false);
    expect(failed.error?.issues[0]?.message).toBe(
      "Which brand? That alone is enough.",
    );
  });

  it("takes a brand alone", () => {
    expect(nameIdentityInput.parse({ brand: "Smartwool" })).toEqual({
      brand: "Smartwool",
    });
  });

  it("trims both fields, because a typed space is not a name", () => {
    expect(
      nameIdentityInput.parse({ brand: "  Smartwool  ", model: " 250 " }),
    ).toEqual({ brand: "Smartwool", model: "250" });
  });

  it("refuses a model that is only whitespace", () => {
    // It trims to "", and an empty product name would create a canonical
    // product named after nothing.
    expect(
      nameIdentityInput.safeParse({ brand: "S", model: " ".repeat(3) }).success,
    ).toBe(false);
  });

  it("needs to know which garment is being named", () => {
    expect(nameGarmentInput().safeParse({ brand: "Smartwool" }).success).toBe(
      false,
    );
    // A ULID, not any non-empty string: item ids are ULIDs everywhere else
    // and this is a trust boundary.
    expect(
      nameGarmentInput().safeParse({ brand: "Smartwool", itemId: "abc" })
        .success,
    ).toBe(false);
    expect(
      nameGarmentInput().safeParse({
        brand: "Smartwool",
        itemId: newUlid(),
        shown: { brand: NOTHING, name: "Merino base layer" },
      }).success,
    ).toBe(true);
  });

  it("needs what the page showed, so the naming is held to it (#1407)", () => {
    const itemId = newUlid();
    // A tab open across the deploy sends none; a reload does.
    expect(
      nameGarmentInput().safeParse({ brand: "Smartwool", itemId }).success,
    ).toBe(false);
    expect(
      nameGarmentInput().parse({
        brand: "Smartwool",
        itemId,
        shown: { brand: "Plain", name: " As stored " },
      }).shown,
    ).toStrictEqual({ brand: "Plain", name: " As stored " });
    expect(
      nameGarmentInput().safeParse({
        brand: "Smartwool",
        itemId,
        shown: { brand: "b".repeat(GARMENT_BRAND_MAX + 1), name: "x" },
      }).success,
    ).toBe(false);
    expect(
      nameGarmentInput().safeParse({
        brand: "Smartwool",
        itemId,
        shown: { brand: NOTHING, name: "n".repeat(GARMENT_NAME_MAX + 1) },
      }).success,
    ).toBe(false);
  });

  it("bounds the brand prefix a keystroke can send", () => {
    expect(brandPrefixInput.safeParse({ brand: "S" }).success).toBe(true);
    expect(brandPrefixInput.safeParse({ brand: "S".repeat(61) }).success).toBe(
      false,
    );
  });
});
