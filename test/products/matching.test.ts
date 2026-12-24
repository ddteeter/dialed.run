import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import {
  brandDomains,
  productCodes,
  productLinks,
  productMatchDecisions,
  products,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { ProductCode } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { normalizeIdentity } from "../../src/lib/normalize";
import { nowSeconds } from "../../src/lib/now";
import {
  brandNamed,
  matchPage,
  matchProduct,
} from "../../src/modules/products/matching";
import {
  MAX_CANDIDATES,
  NEAR,
} from "../../src/modules/products/matching/score";
import {
  type MatchFacts,
  type MatchModel,
  type ModelAnswer,
} from "../../src/modules/products/matching/decide";
import {
  mapCodes,
  productOfCodes,
  trustedCodes,
} from "../../src/modules/products/matching/codes";
import {
  isNear,
  nearest,
  nearness,
} from "../../src/modules/products/matching/score";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

function db() {
  return primaryCoreDb();
}

async function brandWith(...names: string[]) {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  const ids: string[] = [];
  for (const name of names) {
    const made = await createOrGetProduct(db(), {
      brandId: brand.id,
      name,
      createdBy: newUlid(),
    });
    ids.push(made.id);
  }
  return { brand, ids };
}

function factsFor(
  brand: { id: string; name: string },
  name: string,
  extra: Partial<MatchFacts> = {},
): MatchFacts {
  return {
    brandId: brand.id,
    brandName: brand.name,
    name,
    isBrandPage: false,
    codes: [],
    ...extra,
  };
}

function modelAnswering(
  answer: (candidates: readonly { id: string }[]) => ModelAnswer,
) {
  const ask = vi.fn((question: { candidates: readonly { id: string }[] }) =>
    Promise.resolve(answer(question.candidates)),
  );
  const model: MatchModel = { name: "fake-model", threshold: 0.9, ask };
  return { model, ask };
}

/**
 * An answer that comes only once the call is given up on: after the
 * timeout has already answered for it.
 */
function lateAnswer(signal: AbortSignal): Promise<ModelAnswer> {
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      resolve({ choice: "new", probability: 1 });
    });
  });
}

const OFF = { path: "save", model: undefined, timeoutMs: 3000 } as const;

async function codedId(brandId: string, codes: readonly ProductCode[]) {
  const row = await productOfCodes(
    db(),
    brandId,
    codes,
    eq(products.status, "active"),
  );
  return row?.id;
}

async function sourcedOf(brandId: string) {
  return db()
    .select({ productId: productCodes.productId, source: productCodes.source })
    .from(productCodes)
    .where(eq(productCodes.brandId, brandId));
}

async function logOf(brandId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.brandId, brandId));
}

async function productOf(productId: string) {
  return db().select().from(products).where(eq(products.id, productId));
}

async function linksOf(productId: string) {
  return db()
    .select()
    .from(productLinks)
    .where(eq(productLinks.productId, productId));
}

async function codesOf(productId: string) {
  return db()
    .select({ kind: productCodes.kind, code: productCodes.code })
    .from(productCodes)
    .where(eq(productCodes.productId, productId));
}

describe("nearness and nearest", () => {
  it("is the share of the shorter name's words the other has", () => {
    expect(
      nearness("Graves PX Shell Jacket", "Graves PX Shell Jacket Men's Black"),
    ).toBe(1);
    expect(nearness("Rover Tee", "Van Cortlandt Tee")).toBe(0.5);
    expect(nearness('Speed Short 5"', 'Speed Short 7"')).toBeCloseTo(2 / 3);
    expect(nearness("Rover Tee", "Bislett Pants")).toBe(0);
    expect(nearness("™", "Rover Tee")).toBe(0);
    expect(nearness("Rover Tee", "")).toBe(0);
  });

  it("never calls two names with no words near", () => {
    expect(nearness("", "")).toBe(0);
    expect(nearness("™", "®")).toBe(0);
    expect(isNear("", "")).toBe(false);
  });

  it("is near only past NEAR, not at it", () => {
    expect(isNear("Rover Tee", "Van Cortlandt Tee")).toBe(false);
    expect(isNear('Speed Short 5"', 'Speed Short 7"')).toBe(true);
    expect(isNear("Rover Tee", "Rover Tee Men's Black")).toBe(true);
  });

  it("keeps only those past NEAR, nearest first, then by name, at most eight", () => {
    expect(NEAR).toBe(0.5);
    const catalogue = [
      { id: "far", name: "Van Cortlandt Tee" },
      { id: "b", name: "Rover Tee Long Sleeve" },
      { id: "a", name: "Rover Tee" },
      { id: "c", name: "Rover Crew Tee" },
      { id: "d", name: "Alpha Rover Tee" },
    ];
    // All four hold "Rover Tee" whole; fewer words apart comes first.
    expect(
      nearest("Rover Tee", catalogue).map((one) => one.candidate.id),
    ).toEqual(["a", "d", "c", "b"]);
    const many = Array.from({ length: 12 }, (_, index) => ({
      id: String(index),
      name: `Rover Tee ${String(index).padStart(2, "0")}`,
    }));
    const shown = nearest("Rover Tee", many);
    expect(shown).toHaveLength(MAX_CANDIDATES);
    expect(MAX_CANDIDATES).toBe(8);
    expect(shown[0]).toEqual({
      product: many[0],
      candidate: { id: "0", name: "Rover Tee 00", score: 1 },
    });
  });
});

describe("codes", () => {
  const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
  const sku: ProductCode = { kind: "sku", code: "RT-1" };

  it("trusts a GTIN from any page and a style number only from the brand's", () => {
    expect(trustedCodes([gtin, sku], false)).toEqual([gtin]);
    expect(trustedCodes([gtin, sku], true)).toEqual([gtin, sku]);
  });

  it("maps codes to a product, keeps the first mapping, and finds it by any", async () => {
    const { brand, ids } = await brandWith("Rover Tee", "Bislett Pants");
    const [rover = "", bislett = ""] = ids;
    const many = Array.from({ length: 45 }, (_, index) => ({
      kind: "mpn" as const,
      code: `M-${String(index)}`,
    }));
    await mapCodes(db(), brand.id, rover, [gtin, ...many], "other");
    await mapCodes(db(), brand.id, bislett, [gtin, sku], "other");
    expect(await codedId(brand.id, [gtin])).toBe(rover);
    expect(await codedId(brand.id, [sku])).toBe(bislett);
    expect(await codedId(brand.id, [{ kind: "mpn", code: "M-44" }])).toBe(
      rover,
    );
    // The kind is part of the code: an mpn is not a sku of the same text.
    expect(
      await codedId(brand.id, [{ kind: "sku", code: "M-44" }]),
    ).toBeUndefined();
    // Another brand's same number is another product's.
    const other = await brandWith();
    expect(await codedId(other.brand.id, [gtin])).toBeUndefined();
    const mapped = await db()
      .select()
      .from(productCodes)
      .where(eq(productCodes.brandId, brand.id));
    expect(mapped).toHaveLength(47);
  });

  it("maps every code of a brand page that lists a shoe in many sizes (#2240)", async () => {
    // A brand's upsert binds its source twice more than an insert does, so
    // the statement has fewer codes to spare under D1's cap.
    const { brand, ids } = await brandWith("Rover Tee");
    const [rover = ""] = ids;
    const sizes = Array.from({ length: 41 }, (_, index) => ({
      kind: "sku" as const,
      code: `S-${String(index)}`,
    }));
    await mapCodes(db(), brand.id, rover, sizes, "brand");
    expect(await sourcedOf(brand.id)).toEqual(
      sizes.map(() => ({ productId: rover, source: "brand" })),
    );
  });

  it("lets a brand page's code replace another page's mapping", async () => {
    const { brand, ids } = await brandWith("Rover Tee", "Bislett Pants");
    const [rover = "", bislett = ""] = ids;
    await mapCodes(db(), brand.id, rover, [gtin], "other");
    await mapCodes(db(), brand.id, bislett, [gtin], "brand");
    expect(await sourcedOf(brand.id)).toEqual([
      { productId: bislett, source: "brand" },
    ]);
  });

  it("never lets another page's code replace a brand page's mapping", async () => {
    const { brand, ids } = await brandWith("Rover Tee", "Bislett Pants");
    const [rover = "", bislett = ""] = ids;
    await mapCodes(db(), brand.id, rover, [gtin], "brand");
    await mapCodes(db(), brand.id, bislett, [gtin], "other");
    await mapCodes(db(), brand.id, bislett, [gtin], "brand");
    expect(await sourcedOf(brand.id)).toEqual([
      { productId: rover, source: "brand" },
    ]);
  });
});

describe("matchProduct", () => {
  it("takes a mapped code first when its product's name is near the page's", async () => {
    const { brand, ids } = await brandWith(
      "Rover Tee",
      "Rover Tee Long Sleeve",
    );
    const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
    await mapCodes(db(), brand.id, ids[1] ?? "", [gtin], "other");
    const decision = await matchProduct(
      db(),
      factsFor(brand, "Rover Tee", { codes: [gtin] }),
      OFF,
    );
    expect(decision).toMatchObject({ rule: "code", product: { id: ids[1] } });
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).not.toHaveProperty("codeProduct");
    expect(JSON.parse(logged?.candidates ?? "")).toEqual([]);
  });

  it("goes by the names when a mapped code's product is named apart, and logs the coded product", async () => {
    const { brand, ids } = await brandWith("Rover Tee", "Bislett Pants");
    const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
    await mapCodes(db(), brand.id, ids[1] ?? "", [gtin], "other");
    const decision = await matchProduct(
      db(),
      factsFor(brand, "Rover Tee", { codes: [gtin] }),
      OFF,
    );
    expect(decision).toMatchObject({ rule: "exact", product: { id: ids[0] } });
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      name: "Rover Tee",
      codeProduct: ids[1],
    });
  });

  it("matches by code only an active product", async () => {
    const { brand, ids } = await brandWith("Rover Tee");
    const rover = ids[0] ?? "";
    const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
    await mapCodes(db(), brand.id, rover, [gtin], "other");
    const facts = factsFor(brand, "Rover Tee Men's", { codes: [gtin] });
    expect(await matchProduct(db(), facts, OFF)).toMatchObject({
      rule: "code",
      product: { id: rover },
    });
    await db()
      .update(products)
      .set({ status: "hidden" })
      .where(eq(products.id, rover));
    expect(await matchProduct(db(), facts, OFF)).toEqual({ rule: "far" });
  });

  it("does not take a retailer's style number", async () => {
    const { brand, ids } = await brandWith("Bislett Pants");
    const sku: ProductCode = { kind: "sku", code: "BP-1" };
    await mapCodes(db(), brand.id, ids[0] ?? "", [sku], "other");
    const facts = factsFor(brand, "Bislett Pants Men's", { codes: [sku] });
    expect(await matchProduct(db(), facts, OFF)).toEqual({ rule: "fallback" });
    expect(
      await matchProduct(db(), { ...facts, isBrandPage: true }, OFF),
    ).toMatchObject({ rule: "code", product: { id: ids[0] } });
  });

  it("takes the product the cleaned name is", async () => {
    const { brand, ids } = await brandWith("Rover Tee");
    const decision = await matchProduct(
      db(),
      factsFor(brand, `${brand.name} Rover Tee | Running Warehouse`),
      OFF,
    );
    expect(decision).toMatchObject({ rule: "exact", product: { id: ids[0] } });
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.candidates ?? "")).toEqual([]);
  });

  it("takes no product by name for a name with no words", async () => {
    const { brand, ids } = await brandWith("Rover Tee");
    // A product stored with no identity: a wordless name must not find it.
    await db()
      .update(products)
      .set({ normalizedName: "" })
      .where(eq(products.id, ids[0] ?? ""));
    expect(await matchProduct(db(), factsFor(brand, "™"), OFF)).toEqual({
      rule: "far",
    });
  });

  it("finds a product stored under its name before names were cleaned", async () => {
    const { brand, ids } = await brandWith("Bislett Pants");
    const legacy = ids[0] ?? "";
    const typed = `${brand.name} Rover Tee`;
    // Stored as names were before cleaning: the brand's own word kept.
    await db()
      .update(products)
      .set({ name: typed, normalizedName: normalizeIdentity(typed) })
      .where(eq(products.id, legacy));
    expect(await matchProduct(db(), factsFor(brand, typed), OFF)).toMatchObject(
      { rule: "exact", product: { id: legacy } },
    );
    // A product under the cleaned name comes first.
    const cleaned = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      createdBy: newUlid(),
    });
    expect(await matchProduct(db(), factsFor(brand, typed), OFF)).toMatchObject(
      { rule: "exact", product: { id: cleaned.id } },
    );
  });

  it("is new without asking when nothing of the brand is near", async () => {
    const { brand } = await brandWith("Van Cortlandt Tee");
    const { model, ask } = modelAnswering(() => ({
      choice: "new",
      probability: 1,
    }));
    const decision = await matchProduct(db(), factsFor(brand, "Rover Tee"), {
      ...OFF,
      model,
    });
    expect(decision).toEqual({ rule: "far" });
    expect(ask).not.toHaveBeenCalled();
  });

  it("is new when the switch is off and a product is near", async () => {
    const { brand, ids } = await brandWith("Rover Tee Long Sleeve");
    const decision = await matchProduct(
      db(),
      factsFor(brand, "Rover Tee"),
      OFF,
    );
    expect(decision).toEqual({ rule: "fallback" });
    const [logged] = await logOf(brand.id);
    expect(logged).toMatchObject({ rule: "fallback", path: "save" });
    expect(logged?.model).toBeNull();
    expect(JSON.parse(logged?.candidates ?? "")).toEqual([
      { id: ids[0], name: "Rover Tee Long Sleeve", score: 1 },
    ]);
  });

  it("leaves a hidden product out of the candidates", async () => {
    const { brand, ids } = await brandWith("Rover Tee Long Sleeve");
    await db()
      .update(products)
      .set({ status: "hidden" })
      .where(eq(products.id, ids[0] ?? ""));
    const decision = await matchProduct(
      db(),
      factsFor(brand, "Rover Tee"),
      OFF,
    );
    expect(decision).toEqual({ rule: "far" });
  });

  it.each([
    [0.9, true],
    [0.95, true],
    [0.89, false],
  ])(
    "takes the model's pick at probability %d: %s",
    async (probability, isTaken) => {
      const { brand, ids } = await brandWith("Rover Tee Long Sleeve");
      const { model, ask } = modelAnswering((candidates) => ({
        choice: candidates[0]?.id ?? "",
        probability,
        tokens: 812,
      }));
      const decision = await matchProduct(
        db(),
        factsFor(brand, "Rover Tee Long Sleeve Men's", {
          domain: "shop.example",
        }),
        { path: "read", model, timeoutMs: 3000 },
      );
      expect(decision.rule).toBe("model");
      expect(decision.product?.id).toBe(isTaken ? ids[0] : undefined);
      const [logged] = await logOf(brand.id);
      expect(logged).toMatchObject({
        path: "read",
        rule: "model",
        model: "fake-model",
        probability,
        threshold: 0.9,
        tokens: 812,
      });
      expect(logged?.productId ?? undefined).toBe(isTaken ? ids[0] : undefined);
      expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
        name: "Rover Tee Long Sleeve Men's",
        domain: "shop.example",
      });
      const asked: unknown = ask.mock.calls[0]?.[0];
      expect(asked).toMatchObject({
        facts: { name: "Rover Tee Long Sleeve Men's" },
        candidates: [{ id: ids[0], name: "Rover Tee Long Sleeve" }],
      });
    },
  );

  it("is new when the model says new, or names no candidate", async () => {
    const { brand } = await brandWith("Rover Tee Long Sleeve");
    for (const choice of ["new", "someone-else"]) {
      const { model } = modelAnswering(() => ({ choice, probability: 1 }));
      expect(
        await matchProduct(db(), factsFor(brand, "Rover Tee"), {
          ...OFF,
          model,
        }),
      ).toEqual({ rule: "model" });
    }
  });

  it("is new, and logs why, when the model fails or takes too long", async () => {
    const { brand } = await brandWith("Rover Tee Long Sleeve");
    const failing: MatchModel = {
      name: "fake-model",
      threshold: 0.9,
      ask: () => Promise.reject(new Error("over MODEL_CALLS_PER_HOUR")),
    };
    expect(
      await matchProduct(db(), factsFor(brand, "Rover Tee"), {
        ...OFF,
        model: failing,
      }),
    ).toEqual({ rule: "fallback" });
    const stuck: MatchModel = {
      name: "fake-model",
      threshold: 0.9,
      ask: (_question, signal) => lateAnswer(signal),
    };
    expect(
      await matchProduct(db(), factsFor(brand, "Rover Tee"), {
        ...OFF,
        model: stuck,
        timeoutMs: 20,
      }),
    ).toEqual({ rule: "fallback" });
    const logged = await logOf(brand.id);
    const errors = logged.map((row) => [
      row.rule,
      row.model,
      row.threshold,
      row.error,
    ]);
    expect(errors).toEqual(
      expect.arrayContaining([
        ["fallback", "fake-model", 0.9, "over MODEL_CALLS_PER_HOUR"],
        ["fallback", "fake-model", 0.9, "No answer in 20 ms"],
      ]),
    );
  });

  it("aborts the model's signal at the timeout", async () => {
    const { brand } = await brandWith("Rover Tee Long Sleeve");
    let seen: AbortSignal | undefined;
    const stuck: MatchModel = {
      name: "fake-model",
      threshold: 0.9,
      ask: (_question, signal) => {
        seen = signal;
        return lateAnswer(signal);
      },
    };
    await matchProduct(db(), factsFor(brand, "Rover Tee"), {
      ...OFF,
      model: stuck,
      timeoutMs: 20,
    });
    expect(seen?.aborted).toBe(true);
  });

  it("keeps a long failure's message short in the log", async () => {
    const { brand } = await brandWith("Rover Tee Long Sleeve");
    const failing: MatchModel = {
      name: "fake-model",
      threshold: 0.9,
      ask: () => Promise.reject(new Error("x".repeat(500))),
    };
    await matchProduct(db(), factsFor(brand, "Rover Tee"), {
      ...OFF,
      model: failing,
    });
    const thrown: MatchModel = {
      ...failing,
      ask: () => Promise.reject(new TypeError("plain")),
    };
    await matchProduct(db(), factsFor(brand, "Rover Tee"), {
      ...OFF,
      model: thrown,
    });
    const logged = await logOf(brand.id);
    const errors = logged.map((row) => row.error);
    expect(errors).toEqual(expect.arrayContaining(["x".repeat(200), "plain"]));
  });

  it("writes one log row a decision, with the brand and the time", async () => {
    const { brand } = await brandWith("Rover Tee");
    const before = nowSeconds();
    await matchProduct(db(), factsFor(brand, "Rover Tee"), OFF);
    await matchProduct(db(), factsFor(brand, "Bislett Pants"), OFF);
    const rows = await logOf(brand.id);
    expect(
      rows.map((row) => row.rule).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(["exact", "far"]);
    for (const row of rows) {
      expect(row.createdAt).toBeGreaterThanOrEqual(before);
      expect(row.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/u);
    }
  });
});

describe("brandNamed", () => {
  it("finds a brand by its identity, and is nothing for a blank name", async () => {
    const { brand } = await brandWith();
    expect(await brandNamed(db(), `  ${brand.name.toUpperCase()}™`)).toEqual({
      id: brand.id,
      name: brand.name,
    });
    expect(await brandNamed(db(), "™")).toBeUndefined();
  });
});

describe("matchPage", () => {
  const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
  const sku: ProductCode = { kind: "sku", code: "RT-1" };

  it("does not settle a page with no name by its code, logs the coded product, and changes nothing of the product", async () => {
    const { brand, ids } = await brandWith("Rover Tee");
    const rover = ids[0] ?? "";
    await mapCodes(db(), brand.id, rover, [gtin], "other");
    const before = await productOf(rover);
    const matched = await matchPage(db(), {
      landed: "https://shop.example/rover?variant=1",
      extracted: { brand: brand.name, codes: [gtin, sku] },
      decisionId: newUlid(),
    });
    expect(matched).toBeUndefined();
    const [logged] = await logOf(brand.id);
    expect(logged).toMatchObject({ path: "read", rule: "far" });
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      name: "",
      domain: "shop.example",
      isBrandPage: false,
      codeProduct: rover,
    });
    // A paste is not a save: no link, no code, no read on the product.
    expect(await productOf(rover)).toEqual(before);
    expect(await linksOf(rover)).toEqual([]);
    expect(await codesOf(rover)).toEqual([{ kind: "gtin", code: gtin.code }]);
  });

  it("is nothing for a page that names no brand", async () => {
    expect(
      await matchPage(db(), {
        landed: "https://shop.example/rover",
        extracted: { name: "Rover Tee" },
        decisionId: newUlid(),
      }),
    ).toBeUndefined();
  });

  it("trusts a page whose landing is not known as no brand's", async () => {
    const { brand, ids } = await brandWith(
      "Rover Tee",
      "Rover Tee Long Sleeve",
    );
    const domain = `${newUlid().toLowerCase()}.example`;
    await db()
      .insert(brandDomains)
      .values({ domain, brandId: brand.id, addedBy: "test", createdAt: 1 });
    await mapCodes(db(), brand.id, ids[1] ?? "", [sku], "brand");
    const page = { name: "Rover Tee", codes: [sku] };
    // Landed on the brand's list: its brand, and its style number trusted.
    expect(
      await matchPage(db(), {
        landed: `https://${domain}/rover`,
        extracted: page,
        decisionId: newUlid(),
      }),
    ).toMatchObject({ id: ids[1] });
    // Not known: no brand of its own naming, so nothing.
    expect(
      await matchPage(db(), {
        landed: undefined,
        extracted: page,
        decisionId: newUlid(),
      }),
    ).toBeUndefined();
    // Not known, its brand named: by name, the style number not trusted.
    const unknown = await matchPage(db(), {
      landed: undefined,
      extracted: { ...page, brand: brand.name },
      decisionId: newUlid(),
    });
    expect(unknown?.id).toBe(ids[0]);
    const logged = await logOf(brand.id);
    const facts = logged.map((row): unknown => JSON.parse(row.facts));
    expect(facts).toContainEqual(
      expect.objectContaining({ isBrandPage: false, name: "Rover Tee" }),
    );
    expect(facts).toContainEqual(
      expect.objectContaining({ isBrandPage: true, domain }),
    );
  });

  it("logs a read's decision once under its id, however often it is made", async () => {
    const { brand, ids } = await brandWith("Rover Tee");
    const decisionId = newUlid();
    const read = {
      landed: "https://shop.example/rover",
      extracted: { brand: brand.name, name: "Rover Tee" },
      decisionId,
    };
    expect(await matchPage(db(), read)).toMatchObject({ id: ids[0] });
    expect(await matchPage(db(), read)).toMatchObject({ id: ids[0] });
    const logged = await logOf(brand.id);
    expect(logged.map((row) => row.id)).toEqual([decisionId]);
    // A page that carries no codes is logged with none.
    expect(JSON.parse(logged[0]?.facts ?? "")).toHaveProperty("codes", []);
  });
});
