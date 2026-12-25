import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  createOrGetBrand,
  createOrGetProduct,
  getProductAttributeDefaultsBulk,
  getProductForDetail,
  newRowsFor,
  productsForBrand,
  resolveProduct,
  searchBrands,
} from "../../src/modules/products/service";
import { withResolvedProduct } from "../../src/modules/closet/service";
import { NEW_SHARED_ROWS_PER_RUNNER_PER_DAY } from "../../src/modules/ops/limits/rate-limit";
import { garmentSchema } from "../../src/lib/contracts";
import { addAccount } from "../feed/helpers";
import { uniqueBrandName } from "./unique-brand";
import {
  brandDomains,
  brands,
  productMatchDecisions,
  products,
  productSnapshots,
  rateLimits,
  wardrobeItems,
  productLinks,
} from "../../src/db/schema-core";
import {
  addProductLink,
  recordLinkRead,
} from "../../src/modules/products/links";
import type { MatchModel } from "../../src/modules/products/matching/decide";
import { isListedProductName } from "../../src/modules/products/matching/names";
import { CURATED_BRANDS } from "../../src/modules/products/seed-brands";
import { normalizeIdentity } from "../../src/lib/normalize";
import { nowSeconds } from "../../src/lib/now";
import { orSqlNull } from "../../src/lib/sql/sql-null";

function db() {
  return primaryCoreDb();
}

describe("products: brand create-if-missing", () => {
  it("two callers typing the same brand (different case/punctuation) share one row", async () => {
    const client = db();
    const first = await createOrGetBrand(client, "Ciele Athletics");
    const second = await createOrGetBrand(client, "ciele  athletics™");
    expect(second.id).toBe(first.id);
  });

  it("prefix autocomplete finds a brand by its normalized prefix", async () => {
    const client = db();
    await createOrGetBrand(client, "Tracksmith");
    const results = await searchBrands(client, "track");
    expect(results.some((brand) => brand.name === "Tracksmith")).toBe(true);
  });

  it("rejects a brand name with no letters or digits", async () => {
    await expect(createOrGetBrand(db(), "!!!")).rejects.toThrow();
  });

  it("saves a brand written in a non-Latin script (R-137)", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, "ミズノ");
    expect(brand.name).toBe("ミズノ");
    expect(brand.normalized).toBe("ミズノ");
    // The half-width spelling is the same brand and lands on the same row.
    const halfWidth = await createOrGetBrand(client, "ﾐｽﾞﾉ");
    expect(halfWidth.id).toBe(brand.id);
    const found = await searchBrands(client, "ミズ");
    expect(found.map((row) => row.id)).toContain(brand.id);
  });

  it("still refuses an emoji-only brand", async () => {
    await expect(createOrGetBrand(db(), "👟️")).rejects.toThrow(
      "Brand name must contain at least one letter or digit.",
    );
  });
});

describe("products: product create-if-missing", () => {
  it("two users typing the same brand+model share one product row", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, "Janji");
    const userA = newUlid();
    const userB = newUlid();
    const first = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Rover Half-Zip",
      createdBy: userA,
    });
    const second = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "rover  half zip",
      createdBy: userB,
    });
    expect(second.id).toBe(first.id);
  });

  it("resolveProduct resolves brand + product together", async () => {
    const client = db();
    const userId = newUlid();
    const { brand, product } = await resolveProduct(client, {
      brandName: "Satisfy",
      productName: "Justice Short",
      createdBy: userId,
    });
    expect(product.brandId).toBe(brand.id);
    expect(product.name).toBe("Justice Short");
  });
});

async function made(sourceUrl?: string) {
  const client = db();
  const brand = await createOrGetBrand(client, uniqueBrandName());
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: "Rover Half-Zip",
    createdBy: newUlid(),
    sourceUrl,
  });
  return { brandId: brand.id, product };
}

describe("products: the first pasted link (design 163, Q1)", () => {
  it("fills the link of a product first made without one", async () => {
    const { brandId, product } = await made();
    const again = await createOrGetProduct(db(), {
      brandId,
      name: "rover half zip",
      createdBy: newUlid(),
      sourceUrl: "https://janji.com/p/rover",
    });
    expect(again.id).toBe(product.id);
    expect(again.sourceUrl).toBe("https://janji.com/p/rover");
  });

  it("keeps the first link when a later paste brings another", async () => {
    const { brandId } = await made("https://janji.com/p/rover");
    // Seen earlier: two saves in one millisecond have no order.
    await db().update(productLinks).set({ firstSeenAt: 1 });
    const again = await createOrGetProduct(db(), {
      brandId,
      name: "Rover Half-Zip",
      createdBy: newUlid(),
      sourceUrl: "https://other.example/rover",
    });
    expect(again.sourceUrl).toBe("https://janji.com/p/rover");
  });

  it("keeps a link when a later save brings none", async () => {
    const { brandId } = await made("https://janji.com/p/rover");
    const again = await createOrGetProduct(db(), {
      brandId,
      name: "Rover Half-Zip",
      createdBy: newUlid(),
    });
    expect(again.sourceUrl).toBe("https://janji.com/p/rover");
  });

  it("leaves what a product reads alone when a later save brings no link", async () => {
    const { brandId, product } = await made();
    const kept = await withUnlinkedSource(product.id);
    const again = await createOrGetProduct(db(), {
      brandId,
      name: "Rover Half-Zip",
      createdBy: newUlid(),
    });
    expect(again.sourceUrl).toBe(kept);
    expect(await sourceOf(product.id)).toBe(kept);
  });
});

/**
 * A product whose `source_url` no row of `product_links` holds: a link
 * kept from before that table that is not https (the backfill kept no
 * row for it), so the product's links would pick none.
 */
async function withUnlinkedSource(productId: string): Promise<string> {
  // Built from its scheme: a lint fixer rewrites a written-out one to https.
  const kept = ["http", "//janji.com/p/rover"].join(":");
  await db()
    .update(products)
    .set({ sourceUrl: kept })
    .where(eq(products.id, productId));
  return kept;
}

async function sourceOf(productId: string) {
  const [row] = await db()
    .select({ sourceUrl: products.sourceUrl })
    .from(products)
    .where(eq(products.id, productId));
  return row?.sourceUrl;
}

describe("products: attribute defaults", () => {
  it("bulk defaults answer for more products than D1 binds in one statement", async () => {
    // The closet asks for every product its garments link to, uncapped,
    // and D1 refuses more than 100 bound parameters in one statement.
    const client = db();
    const ids: string[] = [];
    for (let index = 0; index < 150; index += 1) {
      const { product } = await resolveProduct(client, {
        brandName: "Bulk Brand",
        productName: `Bulk Product ${String(index)}`,
        createdBy: newUlid(),
      });
      ids.push(product.id);
    }

    const defaults = await getProductAttributeDefaultsBulk(client, ids);

    expect(defaults.size).toBe(ids.length);
    expect(ids.every((id) => defaults.has(id))).toBe(true);
  });

  it("returns undefined defaults for a product with no attributes set", async () => {
    const client = db();
    const userId = newUlid();
    const { product } = await resolveProduct(client, {
      brandName: "Blank Brand",
      productName: "Blank Product",
      createdBy: userId,
    });
    const bulk = await getProductAttributeDefaultsBulk(client, [product.id]);
    const defaults = bulk.get(product.id);
    expect(defaults).toBeDefined();
    expect(defaults?.weight).toBeNull();
  });

  it("bulk defaults return an empty map for an empty id list", async () => {
    const defaults = await getProductAttributeDefaultsBulk(db(), []);
    expect(defaults.size).toBe(0);
  });
});

describe("products: the curated brand seed", () => {
  /**
   * Seeding moved from a runtime `ensureBrandsSeeded` guard to a data
   * migration, so what needs proving moved with it: the migration ran, it
   * produced one row per brand, and the ids it wrote are the derived ones
   * (which is what makes re-applying it to a fresh database safe).
   */
  it("is present from the migration, with no duplicates", async () => {
    const client = db();
    const results = await searchBrands(client, "nike", CURATED_BRANDS.length);
    expect(results.filter((brand) => brand.name === "Nike")).toHaveLength(1);
  });

  it("seeded every brand in the curated list", async () => {
    const client = db();
    const rows = await client.select().from(brands);
    const seeded = rows.filter((row) => row.seeded);
    expect(seeded).toHaveLength(CURATED_BRANDS.length);
  });

  it("stored keys agree with the normalizer the app runs today", async () => {
    // The seed's `normalized` column was written by an earlier version of
    // `normalizeIdentity`. If the current one disagreed on any of them,
    // lookups would miss the stored row and create a duplicate beside it.
    const rows = await db()
      .select()
      .from(brands)
      .where(eq(brands.seeded, true));
    const drift = rows.filter(
      (row) => normalizeIdentity(row.name) !== row.normalized,
    );
    expect(rows).toHaveLength(CURATED_BRANDS.length);
    expect(drift).toEqual([]);
  });

  it("normalises names so autocomplete matches regardless of case", async () => {
    const client = db();
    const upper = await searchBrands(client, "NEW BAL", 5);
    expect(upper.map((brand) => brand.name)).toContain("New Balance");
  });
});

/**
 * The identity rules, at the edges.
 *
 * Twenty-one mutants survived here, and they are the kind that produce
 * wrong rows rather than crashes: the `LIKE` escaping could be deleted
 * (making a brand with an underscore in it match everything), the trim
 * could be dropped, `seeded` could flip, and the created-at stamp could be
 * milliseconds. Every existing test asked a question that all of those
 * still answered correctly.
 */

describe("prefix autocomplete refuses to guess", () => {
  it("returns nothing for a prefix that normalises away", async () => {
    // "!!!" has no letters or digits, so there is no prefix to search for.
    // Without the guard this becomes `LIKE '%'` — every brand in the table,
    // presented as if the user had typed something that matched.
    const client = db();
    expect(await searchBrands(client, "!!!")).toStrictEqual([]);
    expect(await searchBrands(client, "")).toStrictEqual([]);
    expect(await searchBrands(client, " ".repeat(3))).toStrictEqual([]);
  });

  it("treats a LIKE metacharacter the user typed as punctuation", async () => {
    // `%` and `_` were LIKE wildcards when the search was a LIKE, and the
    // search is a range now, but the promise is the same: normalisation
    // folds them to a space. A user typing "100%" gets the brands whose
    // names begin "100", not every brand in the table.
    const client = db();
    await createOrGetBrand(client, "Wildcard 100% Wool");
    await createOrGetBrand(client, "Wildcard Zulu");

    // A live `%` here would match anything after "wildcard 100", and the
    // Zulu row would come back too.
    const results = await searchBrands(client, "wildcard 100%");
    expect(results.map((brand) => brand.name)).toStrictEqual([
      "Wildcard 100% Wool",
    ]);
  });
});

describe("what a created row records", () => {
  it("stores the brand name trimmed, and not as part of the seed", async () => {
    // `seeded` is what the curated-list assertions count. A user-typed
    // brand joining that set would inflate it silently.
    const client = db();
    const brand = await createOrGetBrand(client, "  Padded Brand  ");

    expect(brand.name).toBe("Padded Brand");
    expect(brand.seeded).toBe(false);
  });

  it("stores the product name trimmed, unenriched, and stamped in seconds", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, "Stamp Brand");
    const before = nowSeconds();

    const product = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "  Padded Product  ",
      createdBy: newUlid(),
    });

    expect(product.name).toBe("Padded Product");
    // Lane 107's enrichment ladder reads this to decide what to fetch; a
    // product that claims to be enriched is one it will never look at.
    expect(product.extractionStatus).toBe("none");
    expect(product.createdAt).toBeGreaterThanOrEqual(before - 5);
    expect(product.createdAt).toBeLessThanOrEqual(before + 5);
  });

  it("says which name it could not resolve", async () => {
    await expect(createOrGetBrand(db(), "!!!")).rejects.toThrow(/Brand name/);
    const client = db();
    const brand = await createOrGetBrand(client, "Named Failure Brand");
    await expect(
      createOrGetProduct(client, {
        brandId: brand.id,
        name: "***",
        createdBy: newUlid(),
      }),
    ).rejects.toThrow(/Product name/);
  });
});

describe("attribute defaults distinguish false from not-stated", () => {
  it("keeps `false` as false and null as undefined", async () => {
    // `null` means the product page never said. `false` means it said no.
    // A garment inherits defaults where its own column is NULL, so
    // collapsing the two turns "unknown" into "definitely not".
    const client = db();
    const brand = await createOrGetBrand(client, "Attribute Brand");
    const { id } = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Attribute Product",
      createdBy: newUlid(),
    });
    await client
      .update(products)
      .set({ windResistant: true, waterResistant: false })
      .where(eq(products.id, id));

    const bulk = await getProductAttributeDefaultsBulk(client, [id]);
    const defaults = bulk.get(id);

    expect(defaults?.windResistant).toBe(true);
    expect(defaults?.waterResistant).toBe(false);
  });

  it("reports an unstated attribute as undefined, not null", async () => {
    const client = db();
    const { product } = await resolveProduct(client, {
      brandName: "Unstated Brand",
      productName: "Unstated Product",
      createdBy: newUlid(),
    });

    const bulk = await getProductAttributeDefaultsBulk(client, [product.id]);
    const defaults = bulk.get(product.id);

    expect(defaults?.windResistant).toBeUndefined();
    expect(defaults?.waterResistant).toBeUndefined();
  });

  it("answers about several products in one call", async () => {
    const client = db();
    const brand = await createOrGetBrand(client, "Bulk Brand");
    const userId = newUlid();
    const ids: string[] = [];
    for (const name of ["Bulk One", "Bulk Two"]) {
      const row = await createOrGetProduct(client, {
        brandId: brand.id,
        name,
        createdBy: userId,
      });
      ids.push(row.id);
    }

    const defaults = await getProductAttributeDefaultsBulk(client, ids);

    expect(new Set(defaults.keys())).toStrictEqual(new Set(ids));
  });
});

/**
 * Counts reads, because the guard below is about *not* doing one.
 *
 * `createOrGetBrand` refuses a name that normalizes to empty, so no brand
 * row can ever carry `normalized = ""` — which means the early return in
 * `productsForBrand` cannot change the *answer*, only whether a query is
 * sent at all. Asserting the answer therefore proves nothing about it: the
 * lookup returns `[]` either way.
 *
 * What the guard actually buys is a round trip skipped on every keystroke
 * that is still punctuation or whitespace, and autocomplete runs on every
 * keystroke. So that is what gets asserted.
 */
function countingDb(): { db: ReturnType<typeof db>; reads: () => number } {
  let reads = 0;
  const counted = new Proxy(db(), {
    get(target, property, receiver) {
      if (property === "select") reads += 1;
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
  return { db: counted, reads: () => reads };
}

describe("productsForBrand", () => {
  it("does not go to the database for a brand that cannot exist", async () => {
    const punctuation = countingDb();
    expect(await productsForBrand(punctuation.db, "!!!")).toStrictEqual([]);
    expect(punctuation.reads()).toBe(0);

    const blank = countingDb();
    expect(await productsForBrand(blank.db, " ".repeat(3))).toStrictEqual([]);
    expect(blank.reads()).toBe(0);
  });

  it("does go to the database for a name that could be one", async () => {
    // The other half of the counter: without this, a broken proxy that
    // never counted would make the assertions above pass vacuously.
    const real = countingDb();
    expect(await productsForBrand(real.db, "Nobody Has This")).toStrictEqual(
      [],
    );
    expect(real.reads()).toBeGreaterThan(0);
  });

  it("reads each product as its id and name and nothing else", async () => {
    const client = db();
    const brandName = `Brand${newUlid()}`;
    const brand = await createOrGetBrand(client, brandName);
    const made = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Rover",
      createdBy: newUlid(),
    });

    expect(await productsForBrand(client, brandName)).toStrictEqual([
      { id: made.id, name: "Rover" },
    ]);
  });
});

/**
 * A product whose composition columns hold exactly what was passed —
 * `undefined` clears the column, via `orSqlNull`, because drizzle drops an
 * undefined set-value on an UPDATE and the column would silently keep its
 * old value.
 */
async function productWith(
  parts: string | undefined,
  verbatim: string | undefined,
) {
  const client = db();
  const { product } = await resolveProduct(client, {
    brandName: `Comp ${newUlid()}`,
    productName: "A Jacket",
    createdBy: newUlid(),
  });
  await client
    .update(products)
    .set({
      fabricParts: orSqlNull(parts),
      fabricComposition: orSqlNull(verbatim),
    })
    .where(eq(products.id, product.id));
  const detail = await getProductForDetail(client, product.id);
  return detail?.composition;
}

describe("products: composition, on the way back out", () => {
  it("parses the stored parts, in the order they were written", async () => {
    const composition = await productWith(
      JSON.stringify([
        { part: "Body", materials: [{ material: "nylon", pct: 100 }] },
        { part: "Underarm", materials: [{ material: "elastane", pct: 13 }] },
      ]),
      "Body: 100% nylon. Underarm: 13% elastane",
    );

    expect(composition?.parts.map((part) => part.part)).toEqual([
      "Body",
      "Underarm",
    ]);
    expect(composition?.verbatim).toBe(
      "Body: 100% nylon. Underarm: 13% elastane",
    );
  });

  it("reads a malformed parts column as no parts, and still shows verbatim", async () => {
    // The column is `text`, so a read is a trust boundary even though the
    // write was ours. A row from an older deploy must not be what stops
    // garment detail rendering — the verbatim sentence is a separate
    // column and survives.
    const composition = await productWith("{not json", "100% merino");

    expect(composition?.parts).toEqual([]);
    expect(composition?.verbatim).toBe("100% merino");
  });

  it("reads well-formed JSON of the wrong shape as no parts", async () => {
    // `JSON.parse` succeeding says nothing about the shape. This is the
    // case a `as FabricPart[]` cast would have waved through, and it is
    // the one that reaches a component expecting `materials` to exist.
    const composition = await productWith(
      JSON.stringify([{ part: "Body", materials: "nylon" }]),
      "100% nylon",
    );

    expect(composition?.parts).toEqual([]);
  });

  it("reads a null parts column as no parts", async () => {
    const composition = await productWith(undefined, "100% cotton");
    expect(composition?.parts).toEqual([]);
    expect(composition?.verbatim).toBe("100% cotton");
  });

  it("gives undefined verbatim rather than null, so the component has one absent", async () => {
    const composition = await productWith(undefined, undefined);
    expect(composition?.verbatim).toBeUndefined();
  });
});

describe("products: what garment detail learns of enrichment (design 163)", () => {
  it("carries the status, whether specs were written, the age and the page read", async () => {
    const client = db();
    const { product } = await resolveProduct(client, {
      brandName: `Outcome ${newUlid()}`,
      productName: "A Tee",
      sourceUrl: "https://janji.com/p/tee",
      createdBy: newUlid(),
    });
    await client
      .update(products)
      .set({
        extractionStatus: "done",
        extractionTries: 2,
        extracted: JSON.stringify({
          rung: "jsonld",
          found: {},
          written: { weight: "light" },
        }),
      })
      .where(eq(products.id, product.id));

    const detail = await getProductForDetail(client, product.id);

    expect(detail?.extraction).toEqual({
      status: "done",
      hasSpecs: true,
      createdAt: product.createdAt,
      tries: 2,
      sourceUrl: "https://janji.com/p/tee",
      setAsideUrl: undefined,
    });
  });

  it("carries the link it reads once that page is set aside, and no other link's", async () => {
    const client = db();
    const link = "https://janji.com/p/tee";
    const { product } = await resolveProduct(client, {
      brandName: `Set aside ${newUlid()}`,
      productName: "A Tee",
      sourceUrl: link,
      createdBy: newUlid(),
    });
    const setAsideNow = async () => {
      const detail = await getProductForDetail(client, product.id);
      return detail?.extraction.setAsideUrl;
    };
    // Not read yet, then read and the product's, then read and not.
    expect(await setAsideNow()).toBeUndefined();
    await recordLinkRead(client, product, link, { ok: true });
    expect(await setAsideNow()).toBeUndefined();
    await recordLinkRead(client, product, link, { ok: false });
    expect(await setAsideNow()).toBe(link);
    // A second link that reads takes over, and the first is not its page.
    const next = "https://shop.example.com/p/tee";
    await addProductLink(client, product, next);
    await recordLinkRead(client, product, next, { ok: true });
    expect(await setAsideNow()).toBeUndefined();
  });

  it("carries no other product's link set aside", async () => {
    const client = db();
    const link = "https://janji.com/p/tee";
    const [first, second] = await Promise.all(
      ["A Tee", "Another Tee"].map((productName) =>
        resolveProduct(client, {
          brandName: `Two ${newUlid()}`,
          productName,
          sourceUrl: link,
          createdBy: newUlid(),
        }),
      ),
    );
    if (first === undefined || second === undefined) {
      throw new Error("both products are made");
    }
    await recordLinkRead(client, first.product, link, { ok: false });
    const detail = await getProductForDetail(client, second.product.id);
    expect(detail?.extraction.setAsideUrl).toBeUndefined();
  });

  it("has no page to name for a product nobody linked", async () => {
    const client = db();
    const { product } = await resolveProduct(client, {
      brandName: `Unlinked ${newUlid()}`,
      productName: "A Tee",
      createdBy: newUlid(),
    });
    const detail = await getProductForDetail(client, product.id);
    expect(detail?.extraction).toEqual({
      status: "none",
      hasSpecs: false,
      createdAt: product.createdAt,
      tries: undefined,
      sourceUrl: undefined,
      setAsideUrl: undefined,
    });
  });
});

describe("products: one read for garment detail", () => {
  it("answers the attribute defaults and the composition together", async () => {
    // Garment detail wants both from the same row, and asking twice was
    // two round trips plus a second copy of the "is there a product?"
    // branch at the call site.
    const client = db();
    const { product } = await resolveProduct(client, {
      brandName: `Detail ${newUlid()}`,
      productName: "A Jacket",
      createdBy: newUlid(),
    });
    await client
      .update(products)
      .set({
        weight: "light",
        fabric: "synthetic",
        windResistant: true,
        waterResistant: false,
        fabricComposition: "100% nylon",
      })
      .where(eq(products.id, product.id));

    const detail = await getProductForDetail(client, product.id);

    expect(detail?.defaults.weight).toBe("light");
    expect(detail?.defaults.fabric).toBe("synthetic");
    // `true` and `false` are both answers; only null is "not stated".
    expect(detail?.defaults.windResistant).toBe(true);
    expect(detail?.defaults.waterResistant).toBe(false);
    expect(detail?.composition.verbatim).toBe("100% nylon");
  });

  it("reads an unstated flag as undefined, not as false", async () => {
    // The distinction the closet depends on: null means the product did
    // not say, which is what lets the garment's own column stand. Reading
    // it as `false` would answer a question nobody asked.
    const client = db();
    const { product } = await resolveProduct(client, {
      brandName: `Unstated ${newUlid()}`,
      productName: "A Jacket",
      createdBy: newUlid(),
    });

    const detail = await getProductForDetail(client, product.id);

    expect(detail?.defaults.windResistant).toBeUndefined();
    expect(detail?.defaults.waterResistant).toBeUndefined();
  });

  it("answers nothing for a product that does not exist", async () => {
    expect(await getProductForDetail(db(), newUlid())).toBeUndefined();
  });
});

function recordingDb(): {
  client: Parameters<typeof searchBrands>[0];
  last: () => { sql: string; params: unknown[] };
} {
  const seen: { sql: string; params: unknown[] }[] = [];
  const client = drizzle(env.DIALED_CORE, {
    logger: {
      logQuery(sql, params) {
        seen.push({ sql, params });
      },
    },
  });
  return {
    client,
    last: () => {
      const query = seen.at(-1);
      if (query === undefined) throw new Error("no query was issued");
      return query;
    },
  };
}

async function planOf(query: {
  sql: string;
  params: unknown[];
}): Promise<string> {
  const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${query.sql}`)
    .bind(...query.params)
    .all<{ detail: string }>();
  return plan.results.map((row) => row.detail).join("\n");
}

/**
 * Autocomplete runs on every keystroke, and D1 bills rows scanned. A
 * `LIKE 'prefix%'` cannot use the binary-collated `normalized` indexes
 * (SQLite's LIKE is case-insensitive), so it scanned the table; the range
 * the search uses now is an index seek. The plan is the assertion — the
 * results would be identical either way.
 */
describe("prefix autocomplete is an index range", () => {
  it("searches brands through brands_normalized", async () => {
    const { client, last } = recordingDb();
    await searchBrands(client, "track");
    const plan = await planOf(last());
    expect(plan).toContain(
      "USING INDEX brands_normalized (normalized>? AND normalized<?)",
    );
  });

  it("finds a key whose next character is outside the BMP", async () => {
    // The upper bound has to sort after every UTF-8 continuation. U+FFFF
    // would not: 𠀋 (U+2000B) encodes from byte F0, after U+FFFF's EF.
    const client = db();
    const astral = await createOrGetBrand(client, "Rangeprobe\u{2000B}");
    const found = await searchBrands(client, "rangeprobe");
    expect(found.map((row) => row.id)).toContain(astral.id);
  });

  it("stops at the end of the prefix", async () => {
    // The lower bound alone would return every key that sorts after it.
    const client = db();
    const inside = await createOrGetBrand(client, "Boundprobe Alpha");
    const after = await createOrGetBrand(client, "Boundprobf");
    const before = await createOrGetBrand(client, "Boundprobd");
    const found = await searchBrands(client, "boundprobe");
    const ids = found.map((row) => row.id);
    expect(ids).toStrictEqual([inside.id]);
    expect(ids).not.toContain(after.id);
    expect(ids).not.toContain(before.id);
  });
});

describe("suggestions typed rows cannot crowd out (design 232)", () => {
  it("offers a seeded brand ahead of typed brands that sort before it", async () => {
    const client = db();
    const stem = `Zeta${newUlid()}`;
    await client.insert(brands).values({
      id: newUlid(),
      name: stem,
      normalized: normalizeIdentity(stem),
      seeded: true,
    });
    for (let n = 0; n < 8; n += 1) {
      await createOrGetBrand(client, `${stem.toUpperCase()} ${String(n)}`);
    }

    const offered = await searchBrands(client, stem, 8);

    expect(offered[0]?.name).toBe(stem);
  });

  it("offers a model someone besides its maker wears ahead of typed models that sort before it", async () => {
    const client = db();
    const brandName = `Brand${newUlid()}`;
    const brand = await createOrGetBrand(client, brandName);
    const maker = newUlid();
    const worn = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Zephyr",
      createdBy: maker,
    });
    const typist = newUlid();
    for (let n = 0; n < 8; n += 1) {
      const typed = await createOrGetProduct(client, {
        brandId: brand.id,
        name: `!${String(n)} typed`,
        createdBy: typist,
      });
      await linkedGarment(typed.id, typist);
    }
    await linkedGarment(worn.id, maker);
    await linkedGarment(worn.id, newUlid());

    const offered = await productsForBrand(client, brandName, 8);

    expect(offered[0]?.id).toBe(worn.id);
    expect(offered.slice(1).map((product) => product.name)).toStrictEqual(
      Array.from({ length: 7 }, (_, n) => `!${String(n)} typed`),
    );
  });

  it("does not lift a model worn only by its maker", async () => {
    const client = db();
    const brandName = `Brand${newUlid()}`;
    const brand = await createOrGetBrand(client, brandName);
    const maker = newUlid();
    const own = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Zephyr",
      createdBy: maker,
    });
    await linkedGarment(own.id, maker);
    await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Apex",
      createdBy: newUlid(),
    });

    const offered = await productsForBrand(client, brandName, 8);

    expect(offered.map((product) => product.name)).toStrictEqual([
      "Apex",
      "Zephyr",
    ]);
  });
});

async function linkedGarment(productId: string, userId: string): Promise<void> {
  await db().insert(wardrobeItems).values({
    id: newUlid(),
    userId,
    category: "top",
    name: "Linked",
    origin: "manual",
    productId,
    createdAt: nowSeconds(),
  });
}

async function brandWithProduct(name: string) {
  const brand = await createOrGetBrand(db(), uniqueBrandName());
  const product = await createOrGetProduct(db(), {
    brandId: brand.id,
    name,
    createdBy: newUlid(),
  });
  return { brand, product };
}

describe("resolveProduct matches before it makes (design 364 §5)", () => {
  it("names a new product as its brand would, not as a shop's title", async () => {
    const brand = await createOrGetBrand(db(), uniqueBrandName());
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: `${brand.name} Rover Tee | Running Warehouse`,
      createdBy: newUlid(),
    });
    expect(product.name).toBe("Rover Tee");
  });

  it("finds the existing product a shop's title names, and logs the save", async () => {
    const { brand, product: existing } = await brandWithProduct("Rover Tee");
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: `${brand.name} Rover Tee`,
      sourceUrl: "https://shop.example.com/rover",
      createdBy: newUlid(),
    });
    expect(product.id).toBe(existing.id);
    expect(product.sourceUrl).toBe("https://shop.example.com/rover");
    const [logged, ...rest] = await db()
      .select()
      .from(productMatchDecisions)
      .where(eq(productMatchDecisions.brandId, brand.id));
    expect(rest).toEqual([]);
    expect(logged).toMatchObject({
      path: "save",
      rule: "exact",
      productId: existing.id,
    });
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      domain: "shop.example.com",
      isBrandPage: false,
      codes: [],
    });
  });

  it("takes the product the model picks, and adds the save's link to it", async () => {
    const { brand, product: existing } = await brandWithProduct(
      "Rover Tee Long Sleeve",
    );
    const model: MatchModel = {
      name: "fake-model",
      threshold: 0.5,
      ask: ({ candidates }) =>
        Promise.resolve({ choice: candidates[0]?.id ?? "", probability: 1 }),
    };
    const { product } = await resolveProduct(
      db(),
      {
        brandName: brand.name,
        productName: "Rover Tee Long Sleeve Men's",
        sourceUrl: "https://shop.example.com/rover-ls",
        createdBy: newUlid(),
      },
      { path: "save", model, timeoutMs: 3000 },
    );
    expect(product.id).toBe(existing.id);
    expect(product.name).toBe("Rover Tee Long Sleeve");
    expect(product.sourceUrl).toBe("https://shop.example.com/rover-ls");
  });

  it("keeps a matched product's link when the save has none", async () => {
    const { brand, product: existing } = await brandWithProduct("Rover Tee");
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Rover Tee",
      createdBy: newUlid(),
    });
    expect(product).toEqual(existing);
  });

  it("leaves what a matched product reads alone when the save has no link", async () => {
    const { brand, product: existing } = await brandWithProduct("Rover Tee");
    const kept = await withUnlinkedSource(existing.id);
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Rover Tee",
      createdBy: newUlid(),
    });
    expect(product.id).toBe(existing.id);
    expect(product.sourceUrl).toBe(kept);
    expect(await sourceOf(existing.id)).toBe(kept);
  });
});

describe("isListedProductName checks the name as typed and as cleaned (design 232, 364 §6)", () => {
  it("passes a name clean both ways", () => {
    expect(isListedProductName("Janji", "Janji Rover Tee | Shop")).toBe(false);
  });

  it("refuses a name listed as typed", () => {
    expect(isListedProductName("Janji", "Blue Waffle")).toBe(true);
  });

  it("refuses a name whose shop tail, once dropped, leaves a listed phrase", () => {
    expect(isListedProductName("Janji", "Blue Waffle | Shop")).toBe(true);
  });

  it("refuses a name whose leading brand, once dropped, leaves a listed phrase", () => {
    expect(isListedProductName("Janji", "Janji Blue Waffle")).toBe(true);
  });
});

describe("newRowsFor asks for the name a save would use (design 364 §6)", () => {
  it("counts no row for a model named with its brand in front", async () => {
    const { brand } = await brandWithProduct("Rover Tee");
    expect(await newRowsFor(db(), brand.name, `${brand.name} Rover Tee`)).toBe(
      0,
    );
    expect(await newRowsFor(db(), brand.name, "Rover Tee | Shop")).toBe(0);
    expect(await newRowsFor(db(), brand.name, "Rover Shorts")).toBe(1);
  });

  it("counts no row for a product made before names were cleaned", async () => {
    const { brand, product } = await brandWithProduct("Rover Tee");
    // A legacy row keeps the uncleaned identity it was made under.
    await db()
      .update(products)
      .set({ normalizedName: normalizeIdentity(`${brand.name} Rover Tee`) })
      .where(eq(products.id, product.id));
    expect(await newRowsFor(db(), brand.name, `${brand.name} Rover Tee`)).toBe(
      0,
    );
  });

  it("links a product the runner names with its brand, at their day's count", async () => {
    const { brand, product } = await brandWithProduct("Rover Tee");
    const userId = newUlid();
    await addAccount(userId, true);
    await db().insert(rateLimits).values({
      kind: "shared-row-runner",
      subject: userId,
      count: NEW_SHARED_ROWS_PER_RUNNER_PER_DAY,
      windowStartedAt: nowSeconds(),
    });
    const garment = await withResolvedProduct(
      db(),
      garmentSchema.parse({
        category: "top",
        brand: brand.name,
        name: `${brand.name} Rover Tee`,
      }),
      userId,
    );
    expect(garment.productId).toBe(product.id);
  });
});

async function snapshot(
  productId: string,
  url: string,
  rung: "none" | "jsonld",
  fetchedAt: number,
) {
  await db()
    .insert(productSnapshots)
    .values({
      id: newUlid(),
      productId,
      url,
      r2Key: `products/${productId}/${String(fetchedAt)}.html`,
      rung,
      fetchedAt,
    });
}

describe("the page a product's specs came from (design 364 §3)", () => {
  it("names the retailer's page while the brand's is still to be read", async () => {
    const brand = await createOrGetBrand(db(), uniqueBrandName());
    const domain = `${newUlid().toLowerCase()}.example`;
    await db()
      .insert(brandDomains)
      .values({ domain, brandId: brand.id, addedBy: "test", createdAt: 1 });
    const product = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      sourceUrl: "https://shop.example.com/rover",
      createdBy: newUlid(),
    });
    await snapshot(
      product.id,
      "https://shop.example.com/rover",
      "jsonld",
      1000,
    );
    // The brand's link arrives: it is what the product reads next.
    await addProductLink(db(), product, `https://${domain}/rover`);
    await snapshot(product.id, `https://${domain}/rover`, "none", 2000);

    const before = await getProductForDetail(db(), product.id);
    expect(before?.extraction.sourceUrl).toBe("https://shop.example.com/rover");

    await snapshot(product.id, `https://${domain}/rover`, "jsonld", 3000);
    const after = await getProductForDetail(db(), product.id);
    expect(after?.extraction.sourceUrl).toBe(`https://${domain}/rover`);
  });

  it("names the page it is reading before any has been read", async () => {
    const brand = await createOrGetBrand(db(), uniqueBrandName());
    const product = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      sourceUrl: "https://shop.example.com/rover",
      createdBy: newUlid(),
    });
    const detail = await getProductForDetail(db(), product.id);
    expect(detail?.extraction.sourceUrl).toBe("https://shop.example.com/rover");
    const other = await getProductForDetail(db(), `no-such-${newUlid()}`);
    expect(other).toBeUndefined();
  });
});
