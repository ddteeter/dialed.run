import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
  cronCheckpoints,
  productMatchDecisions,
  products,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { normalizeIdentity } from "../../src/lib/normalize";
import {
  backfillProductGenders,
  genderCutoff,
} from "../../src/modules/products/genders";
import {
  FIRING_BOUND,
  GENDER_BACKFILL,
} from "../../src/modules/products/genders/backfill";

/**
 * The gender backfill (design 369 §5): products made before the gender
 * column get one, from the name's word or `men`; a product whose new
 * name another holds is left and logged once, and tried again on each
 * later firing; a firing reads no more than its bound.
 */

const migrations: Record<string, string> = import.meta.glob(
  "../../src/db/migrations/core/*_add_product_gender.sql",
  { query: "?raw", import: "default", eager: true },
);

const CUTOFF = 1000;
const BEFORE = 500;
const SINCE = 2000;

function db() {
  return primaryCoreDb();
}

beforeEach(async () => {
  await db()
    .insert(cronCheckpoints)
    .values({ cronName: GENDER_BACKFILL, lastRunAt: CUTOFF })
    .onConflictDoUpdate({
      target: cronCheckpoints.cronName,
      set: { lastRunAt: CUTOFF },
    });
});

/**
A product as one made before the column is: no gender, the whole name normalized.
*/
async function legacy(
  brandId: string,
  name: string,
  createdAt = BEFORE,
): Promise<string> {
  const id = newUlid();
  await db()
    .insert(products)
    .values({
      id,
      brandId,
      name,
      normalizedName: normalizeIdentity(name),
      createdBy: "u",
      createdAt,
    });
  return id;
}

async function rows(ids: string[]) {
  const found = await db()
    .select({
      id: products.id,
      name: products.name,
      gender: products.gender,
      normalizedName: products.normalizedName,
    })
    .from(products)
    .where(inArray(products.id, ids));
  return ids.map((id) => found.find((row) => row.id === id));
}

/**
Each product's gender, "none" for none.
*/
async function gendersOf(ids: string[]): Promise<string[]> {
  const found = await rows(ids);
  return found.map((row) => row?.gender ?? "none");
}

async function logOf(productId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.productId, productId));
}

/**
No statements beside each fill: the closet's are its own tests'.
*/
function nothingAlongside(): readonly never[] {
  return [];
}

describe("backfillProductGenders", () => {
  it("is cut off where the expand migration marked the column's arrival", () => {
    const [expand] = Object.values(migrations);
    expect(expand).toContain(
      `INSERT INTO \`cron_checkpoints\` (\`cron_name\`, \`last_run_at\`) VALUES ('${GENDER_BACKFILL}', unixepoch())`,
    );
  });

  it("reads the cutoff the expand migration wrote", async () => {
    await db()
      .delete(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, GENDER_BACKFILL));
    expect(await genderCutoff(db())).toBe(0);
    await db()
      .insert(cronCheckpoints)
      .values({ cronName: GENDER_BACKFILL, lastRunAt: 1234 });
    expect(await genderCutoff(db())).toBe(1234);
  });

  it("moves a name's gender word to the gender, and gives every other product men", async () => {
    const brand = newUlid();
    const ids = [
      await legacy(brand, "Women's Rover Tee"),
      await legacy(brand, "Bislett Pants | Kids'"),
      await legacy(brand, "Harrier"),
    ];
    await backfillProductGenders(db(), nothingAlongside);
    expect(await rows(ids)).toStrictEqual([
      {
        id: ids[0],
        name: "Women's Rover Tee",
        gender: "women",
        normalizedName: "rover tee",
      },
      {
        id: ids[1],
        name: "Bislett Pants | Kids'",
        gender: "kids",
        normalizedName: "bislett pants",
      },
      {
        id: ids[2],
        name: "Harrier",
        gender: "men",
        normalizedName: "harrier",
      },
    ]);
  });

  it("keeps the identity a product with no gender word has, though its name now normalizes otherwise", async () => {
    const id = newUlid();
    await db().insert(products).values({
      id,
      brandId: newUlid(),
      name: "Harrier",
      normalizedName: "harrier (an older normalizing)",
      createdBy: "u",
      createdAt: BEFORE,
    });
    await backfillProductGenders(db(), nothingAlongside);
    expect(await rows([id])).toStrictEqual([
      {
        id,
        name: "Harrier",
        gender: "men",
        normalizedName: "harrier (an older normalizing)",
      },
    ]);
  });

  it("leaves a product made since the column, which was saved with none", async () => {
    const id = await legacy(newUlid(), "Men's Rover Tee", SINCE);
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf([id])).toStrictEqual(["none"]);
    expect(await rows([id])).toMatchObject([
      { normalizedName: normalizeIdentity("Men's Rover Tee") },
    ]);
  });

  it("asks for each read product's statements with the gender it is filled with", async () => {
    const brand = newUlid();
    const women = await legacy(brand, "Women's Rover Tee");
    const men = await legacy(brand, "Harrier");
    const asked: [string, string][] = [];
    await backfillProductGenders(db(), (productId, gender) => {
      asked.push([productId, gender]);
      return [];
    });
    // Other files' products share the table, so only these two are read.
    const mine = asked.filter(([id]) => id === women || id === men);
    expect(mine).toHaveLength(2);
    expect(mine).toContainEqual([women, "women"]);
    expect(mine).toContainEqual([men, "men"]);
  });

  it("fills nothing where the migration's row is missing", async () => {
    const id = await legacy(newUlid(), "Rover Tee");
    await db()
      .delete(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, GENDER_BACKFILL));
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf([id])).toStrictEqual(["none"]);
  });

  it("leaves a product whose new identity another holds, and logs it once", async () => {
    const brand = newUlid();
    const held = await legacy(brand, "Rover Tee");
    const left = await legacy(brand, "Men's Rover Tee");
    await backfillProductGenders(db(), nothingAlongside);
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf([held, left])).toStrictEqual(["men", "none"]);
    expect(await rows([held, left])).toMatchObject([
      { normalizedName: "rover tee" },
      { normalizedName: normalizeIdentity("Men's Rover Tee") },
    ]);
    expect(await logOf(left)).toMatchObject([
      {
        id: `gender-backfill:${left}`,
        brandId: brand,
        path: "backfill",
        rule: "gender_held",
        facts: JSON.stringify({ name: "Men's Rover Tee", gender: "men" }),
        candidates: "[]",
        productId: left,
      },
    ]);
    expect(await logOf(held)).toStrictEqual([]);
  });

  it("is held only by the brand's own product of the name", async () => {
    const ids = [
      await legacy(newUlid(), "Rover Tee"),
      await legacy(newUlid(), "Men's Rover Tee"),
    ];
    const brand = newUlid();
    ids.push(
      await legacy(brand, "Women's Rover Tee"),
      await legacy(brand, "Women's Bislett"),
    );
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf(ids)).toStrictEqual([
      "men",
      "men",
      "women",
      "women",
    ]);
  });

  it("reads page after page, past the products it left", async () => {
    const brand = newUlid();
    const ids = [
      await legacy(brand, "Rover Tee"),
      await legacy(brand, "Men's Rover Tee"),
      await legacy(brand, "Kids' Harrier"),
    ];
    // One product a page: a read that started over would take the left
    // one again on every page, and never reach the third.
    await backfillProductGenders(db(), nothingAlongside, {
      pageSize: 1,
      pages: 1000,
    });
    expect(await gendersOf(ids)).toStrictEqual(["men", "none", "kids"]);
  });

  it("reads no more pages than a firing's bound", async () => {
    const brand = newUlid();
    await db()
      .insert(products)
      .values(
        Array.from({ length: 10 }, (_, at) => ({
          id: newUlid(),
          brandId: brand,
          name: `Harrier ${String(at)}`,
          normalizedName: `harrier ${String(at)}`,
          createdBy: "u",
          createdAt: BEFORE,
        })),
      );
    const asked: string[] = [];
    await backfillProductGenders(
      db(),
      (productId) => {
        asked.push(productId);
        return [];
      },
      { pageSize: 2, pages: 3 },
    );
    expect(asked).toHaveLength(6);
    expect(new Set(asked).size).toBe(6);
  });

  it("is bounded to two pages of 50 a firing", () => {
    expect(FIRING_BOUND).toStrictEqual({ pageSize: 50, pages: 2 });
  });

  it("tries a left product again on a later firing, and fills it once nothing holds its name", async () => {
    const brand = newUlid();
    const holder = await legacy(brand, "Rover Tee");
    const left = await legacy(brand, "Women's Rover Tee");
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf([holder, left])).toStrictEqual(["men", "none"]);
    // The name no longer held, as once the old identity index is gone.
    await db()
      .update(products)
      .set({ normalizedName: "rover tee classic" })
      .where(eq(products.id, holder));
    await backfillProductGenders(db(), nothingAlongside);
    expect(await gendersOf([holder, left])).toStrictEqual(["men", "women"]);
    expect(await rows([left])).toMatchObject([{ normalizedName: "rover tee" }]);
    expect(await logOf(left)).toHaveLength(1);
  });
});
