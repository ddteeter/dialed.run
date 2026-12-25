import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { products } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import {
  EXTRACTED_TEXT_MAX,
  MAX_PRODUCT_LINK_LENGTH,
  type ExtractedProduct,
} from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { orSqlNull } from "../../src/lib/sql/sql-null";
import {
  applyExtraction as applyFrom,
  ExtractionConflictError,
  hasWrittenSpecs,
  ledgerPage,
} from "../../src/modules/products/apply-extraction";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

/**
 * The precedence rule, one case-table row per test. What makes these more
 * than a re-statement of the table is the row they run against: a real
 * product in D1, with the ledger read back out of the column rather than
 * held in memory between calls.
 */

function db() {
  return primaryCoreDb();
}

const PAGE = "https://janji.com/p/tee";

/**
What `answer` says, applied as read from `PAGE`.
*/
function applyExtraction(
  client: Parameters<typeof applyFrom>[0],
  productId: string,
  answer: ExtractedProduct,
  rung: Parameters<typeof applyFrom>[3],
) {
  return applyFrom(client, productId, answer, rung, PAGE);
}

async function freshProduct(): Promise<string> {
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: `Tee ${newUlid()}`,
    createdBy: newUlid(),
  });
  return product.id;
}

async function rowOf(productId: string) {
  const [row] = await db()
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (row === undefined) throw new Error("row vanished");
  return row;
}

const MERINO: ExtractedProduct = {
  name: "Repeat Merino Tech Tee",
  brand: "Janji",
  fabricComposition: {
    verbatim: "47% merino wool, 53% nylon",
    parts: [
      {
        materials: [
          { material: "merino wool", pct: 47 },
          { material: "nylon", pct: 53 },
        ],
      },
    ],
  },
  weight: "light",
  fabric: "merino",
  windResistant: false,
  waterResistant: true,
  categoryHint: "top",
  type: "tee",
  layer: "base",
};

describe("applyExtraction: filling", () => {
  it("fills every never-set column and records what it wrote", async () => {
    const id = await freshProduct();
    const report = await applyExtraction(db(), id, MERINO, "text");

    expect(report).toStrictEqual({
      filled: [
        "fabricComposition",
        "weight",
        "fabric",
        "windResistant",
        "waterResistant",
        "categoryHint",
        "type",
        "layer",
      ],
      refreshed: [],
      kept: [],
    });

    const row = await rowOf(id);
    expect(row.fabricComposition).toBe("47% merino wool, 53% nylon");
    expect(JSON.parse(row.fabricParts ?? "")).toStrictEqual(
      MERINO.fabricComposition?.parts,
    );
    expect(row.weight).toBe("light");
    expect(row.fabric).toBe("merino");
    // `false` is a finding, not an absence — it must land as false.
    expect(row.windResistant).toBe(false);
    expect(row.waterResistant).toBe(true);
    expect(row.categoryHint).toBe("top");
    expect(row.type).toBe("tee");
    expect(row.layer).toBe("base");
    expect(row.extractionStatus).toBe("done");

    // The ledger: the full find, the rung, and the precedence record.
    expect(JSON.parse(row.extracted ?? "")).toStrictEqual({
      rung: "text",
      page: PAGE,
      found: MERINO,
      written: {
        fabricComposition: "47% merino wool, 53% nylon",
        weight: "light",
        fabric: "merino",
        windResistant: false,
        waterResistant: true,
        categoryHint: "top",
        type: "tee",
        layer: "base",
      },
    });
  });

  it("writes an empty parts list when the composition is verbatim only", async () => {
    const id = await freshProduct();
    await applyExtraction(
      db(),
      id,
      { fabricComposition: { verbatim: "Merino blend" } },
      "llm",
    );
    const row = await rowOf(id);
    expect(row.fabricComposition).toBe("Merino blend");
    expect(row.fabricParts).toBe("[]");
  });

  it("keeps a free-text category hint out of the enum column", async () => {
    // "men's pants/jogger" is what a shop writes; the column is an enum
    // the closet reads. Only an exact member lands, the rest stays in
    // `found` for a mapper that does not exist yet.
    const id = await freshProduct();
    const report = await applyExtraction(
      db(),
      id,
      { categoryHint: "men's pants/jogger" },
      "shopify",
    );
    expect(report.filled).toStrictEqual([]);
    const row = await rowOf(id);
    expect(row.categoryHint).toBeNull();
    expect(JSON.parse(row.extracted ?? "")).toMatchObject({
      found: { categoryHint: "men's pants/jogger" },
      written: {},
    });

    // Case and whitespace are not what makes it a member.
    await applyExtraction(db(), id, { categoryHint: "  Bottom " }, "shopify");
    const after = await rowOf(id);
    expect(after.categoryHint).toBe("bottom");
  });

  it("reports nothing and writes nothing when the ladder found nothing", async () => {
    const id = await freshProduct();
    const report = await applyExtraction(db(), id, {}, "none");
    expect(report).toStrictEqual({ filled: [], refreshed: [], kept: [] });
    const row = await rowOf(id);
    expect(row.extractionStatus).toBe("done");
    expect(JSON.parse(row.extracted ?? "")).toStrictEqual({
      rung: "none",
      found: {},
      written: {},
    });
  });

  it("fails on a product that does not exist", async () => {
    await expect(
      applyExtraction(db(), newUlid(), MERINO, "text"),
    ).rejects.toThrow(/not found/u);
  });
});

describe("applyExtraction: precedence", () => {
  it("refreshes a column it wrote when the ladder finds something new", async () => {
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "light" }, "og");
    const report = await applyExtraction(db(), id, { weight: "mid" }, "text");

    expect(report).toStrictEqual({
      filled: [],
      refreshed: ["weight"],
      kept: [],
    });
    const row = await rowOf(id);
    expect(row.weight).toBe("mid");
    expect(JSON.parse(row.extracted ?? "")).toMatchObject({
      rung: "text",
      written: { weight: "mid" },
    });
  });

  it("does nothing to a column whose value it already wrote", async () => {
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "light" }, "og");
    const report = await applyExtraction(db(), id, { weight: "light" }, "og");
    expect(report).toStrictEqual({ filled: [], refreshed: [], kept: [] });
  });

  it("never overwrites a column a human edited, and says so", async () => {
    const id = await freshProduct();
    await applyExtraction(
      db(),
      id,
      { weight: "light", fabric: "merino" },
      "og",
    );
    // The edit: a person corrects the weight by hand.
    await db()
      .update(products)
      .set({ weight: "heavy" })
      .where(eq(products.id, id));

    const report = await applyExtraction(
      db(),
      id,
      { weight: "mid", fabric: "blend" },
      "text",
    );
    expect(report).toStrictEqual({
      filled: [],
      refreshed: ["fabric"],
      kept: ["weight"],
    });
    const row = await rowOf(id);
    expect(row.weight).toBe("heavy");
    expect(row.fabric).toBe("blend");
    // The ledger still says what *we* wrote, which is what keeps the column
    // theirs on every later run: it will never equal "light" again.
    expect(JSON.parse(row.extracted ?? "")).toMatchObject({
      written: { weight: "light", fabric: "blend" },
    });

    // And a later run, better ladder or not, still leaves it alone.
    const later = await applyExtraction(db(), id, { weight: "light" }, "llm");
    expect(later.kept).toStrictEqual(["weight"]);
    const after = await rowOf(id);
    expect(after.weight).toBe("heavy");
  });

  it("never refills a column a human cleared", async () => {
    // The case fill-only-what-is-null cannot see: after the clear, the
    // column is null exactly as it was before anyone touched it. Only the
    // ledger knows the difference.
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "light" }, "og");
    await db()
      .update(products)
      .set({ weight: sql`NULL` })
      .where(eq(products.id, id));

    const report = await applyExtraction(db(), id, { weight: "light" }, "og");
    expect(report).toStrictEqual({
      filled: [],
      refreshed: [],
      kept: ["weight"],
    });
    const after = await rowOf(id);
    expect(after.weight).toBeNull();
  });

  it("keeps a column it once wrote when a later run has nothing to say about it", async () => {
    // Absent is not "clear it": a rung that did not find the weight this
    // time does not un-find it.
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "light" }, "og");
    await applyExtraction(db(), id, { fabric: "merino" }, "text");
    const row = await rowOf(id);
    expect(row.weight).toBe("light");
    expect(JSON.parse(row.extracted ?? "")).toMatchObject({
      written: { weight: "light", fabric: "merino" },
    });
  });

  it("treats a false it wrote as its own, and refreshes it to true", async () => {
    // Booleans are the cell type most likely to be mishandled by a
    // truthiness check: false must compare equal to the false we wrote.
    const id = await freshProduct();
    await applyExtraction(db(), id, { windResistant: false }, "og");
    const report = await applyExtraction(
      db(),
      id,
      { windResistant: true },
      "text",
    );
    expect(report.refreshed).toStrictEqual(["windResistant"]);
    const after = await rowOf(id);
    expect(after.windResistant).toBe(true);
  });
});

async function pageOf(productId: string): Promise<string | undefined> {
  const { extracted } = await rowOf(productId);
  return ledgerPage(extracted);
}

describe("ledgerPage: the page the facts last came from (#2247)", () => {
  it("is the page of the latest read applied", async () => {
    const id = await freshProduct();
    expect(await pageOf(id)).toBeUndefined();
    await applyExtraction(db(), id, { weight: "mid" }, "og");
    expect(await pageOf(id)).toBe(PAGE);
    const next = "https://www.rei.com/p/tee";
    await applyFrom(db(), id, { weight: "light" }, "og", next);
    expect(await pageOf(id)).toBe(next);
  });

  it("keeps an address as long as a link may be, and leaves out a longer one, so the ledger still reads", async () => {
    const longest = `${PAGE}?`.padEnd(MAX_PRODUCT_LINK_LENGTH, "a");
    for (const [page, kept] of [
      [longest, longest],
      [`${longest}a`, undefined],
    ] as const) {
      const id = await freshProduct();
      await applyFrom(db(), id, { weight: "mid" }, "og", page);
      const { extracted } = await rowOf(id);
      expect(ledgerPage(extracted)).toBe(kept);
      expect(hasWrittenSpecs(extracted)).toBe(true);
    }
  });

  it("stays the page that gave the facts when a later page gives none of them", async () => {
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "mid" }, "og");
    const brand = "https://brand.example/tee";
    await applyFrom(db(), id, { name: "Tee" }, "og", brand);
    expect(await pageOf(id)).toBe(PAGE);
    // Nor when it only disagrees with what a person chose.
    await db()
      .update(products)
      .set({ weight: "heavy" })
      .where(eq(products.id, id));
    await applyFrom(db(), id, { weight: "light" }, "og", brand);
    expect(await pageOf(id)).toBe(PAGE);
  });

  it("moves to a later page that says the same as the product already has", async () => {
    const id = await freshProduct();
    await applyExtraction(db(), id, { weight: "mid" }, "og");
    const brand = "https://brand.example/tee";
    await applyFrom(db(), id, { weight: "mid" }, "og", brand);
    expect(await pageOf(id)).toBe(brand);
  });

  it("names no page while none has given a fact", async () => {
    const id = await freshProduct();
    await applyExtraction(db(), id, { name: "Tee" }, "og");
    expect(await pageOf(id)).toBeUndefined();
  });

  it("is nothing for a ledger it cannot read", () => {
    expect(ledgerPage("{not json")).toBeUndefined();
  });
});

describe("applyExtraction: the row changing underneath", () => {
  it("throws rather than clobber when two runs race on one row", async () => {
    // Both read the same ledger; the first update matches it and wins, the
    // second matches nothing. The loser must throw — a redelivery re-runs
    // it against the new ledger — and must not have written anything.
    const id = await freshProduct();
    const results = await Promise.allSettled([
      applyExtraction(db(), id, { weight: "light" }, "og"),
      applyExtraction(db(), id, { weight: "heavy" }, "text"),
    ]);
    const outcomes = results.map((result) => result.status);
    expect(outcomes.filter((status) => status === "rejected")).toHaveLength(1);
    const loser = results.find((result) => result.status === "rejected");
    expect(loser?.reason).toBeInstanceOf(ExtractionConflictError);
    // Named and worded, because this is the error a consumer will match on
    // and a human will read in a DLQ report.
    expect(loser?.reason).toMatchObject({
      name: "ExtractionConflictError",
      message: `Product ${id} changed while extraction was being applied`,
    });

    const row = await rowOf(id);
    const ledger: unknown = JSON.parse(row.extracted ?? "");
    // Whichever won, the column and the ledger agree with each other.
    expect(ledger).toMatchObject({ written: { weight: row.weight } });
  });

  it("throws for the second of two runs that write different columns, so the ledger loses neither", async () => {
    // No column is shared, so only the ledger shows the second its read is
    // old; written over, it would forget what the first one wrote.
    const id = await freshProduct();
    const results = await Promise.allSettled([
      applyExtraction(db(), id, { weight: "light" }, "og"),
      applyExtraction(db(), id, { fabric: "merino" }, "text"),
    ]);
    const refused = results.filter((result) => result.status === "rejected");
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toBeInstanceOf(ExtractionConflictError);
  });

  it.each([
    ["a blank a person filled", {}, "heavy"],
    ["its own value a person changed", { weight: "mid" }, "heavy"],
    ["its own value a person cleared", { weight: "mid" }, undefined],
  ] as const)(
    "throws rather than write over %s between the read and the update (#2247)",
    async (_, before, edited) => {
      // The Desk's Apply writes the column and never the ledger, so the
      // ledger alone cannot show the change. Sent together: the edit
      // reaches D1 after the read, and before the update that waits for it.
      const id = await freshProduct();
      await applyExtraction(db(), id, before, "og");
      const [applied] = await Promise.allSettled([
        applyExtraction(db(), id, { weight: "light" }, "og"),
        db()
          .update(products)
          .set({ weight: orSqlNull(edited) })
          .where(eq(products.id, id)),
      ]);
      expect(applied).toMatchObject({
        status: "rejected",
        reason: { name: "ExtractionConflictError" },
      });
      const after = await rowOf(id);
      expect(after.weight ?? undefined).toBe(edited);
    },
  );

  it("refuses to write over a ledger it cannot read", async () => {
    // A corrupted ledger is a ledger that cannot prove precedence. The safe
    // answer is a failed job a human sees, not a fresh start that overwrites
    // whatever a person may have typed.
    const id = await freshProduct();
    await db()
      .update(products)
      .set({ extracted: "{not json", weight: "heavy" })
      .where(eq(products.id, id));
    await expect(
      applyExtraction(db(), id, { weight: "light" }, "og"),
    ).rejects.toThrow();
    const after = await rowOf(id);
    expect(after.weight).toBe("heavy");

    await db()
      .update(products)
      .set({ extracted: JSON.stringify({ rung: "og" }) })
      .where(eq(products.id, id));
    await expect(
      applyExtraction(db(), id, { weight: "light" }, "og"),
    ).rejects.toThrow();
    const after2 = await rowOf(id);
    expect(after2.weight).toBe("heavy");
  });
});

const ledger = (written: Record<string, string | boolean>) =>
  JSON.stringify({ rung: "og", found: {}, written });

describe("hasWrittenSpecs: specs found, or a page with nothing (round 43 #94)", () => {
  it("is true once enrichment wrote a column", () => {
    expect(hasWrittenSpecs(ledger({ fabric: "merino" }))).toBe(true);
  });

  it("is false for a page read that wrote nothing", () => {
    expect(hasWrittenSpecs(ledger({}))).toBe(false);
  });

  it("is false for a product with no ledger", async () => {
    // The empty column, as D1 returns it for a product never enriched.
    const row = await rowOf(await freshProduct());
    expect(hasWrittenSpecs(row.extracted)).toBe(false);
  });

  it("answers false, never throws, for a ledger it cannot read", () => {
    // Garment detail asks this about someone else's product; a malformed
    // row must not be what stops the screen rendering.
    expect(hasWrittenSpecs("{not json")).toBe(false);
    expect(hasWrittenSpecs(JSON.stringify({ written: { fabric: 1 } }))).toBe(
      false,
    );
  });
});

describe("a ledger an earlier deploy wrote", () => {
  it("reads, leaving a column no longer written and an extra finding unread", () => {
    expect(hasWrittenSpecs(ledger({ retired: "x" }))).toBe(false);
    expect(hasWrittenSpecs(ledger({ retired: "x", fabric: "merino" }))).toBe(
      true,
    );
    const withExtras = JSON.stringify({
      rung: "jsonld",
      found: { name: "Rover", extras: { sku: "RHZ-1" } },
      written: { fabric: "merino" },
    });
    expect(hasWrittenSpecs(withExtras)).toBe(true);
  });

  it("reads a cell as long as an extraction's text, and no longer", () => {
    const longest = "a".repeat(EXTRACTED_TEXT_MAX);
    expect(hasWrittenSpecs(ledger({ fabricComposition: longest }))).toBe(true);
    expect(hasWrittenSpecs(ledger({ fabricComposition: `${longest}a` }))).toBe(
      false,
    );
  });
});

describe("applyExtraction: only what reads back is stored (SA-L17)", () => {
  it("drops a field that fails its own schema, keeps the rest, and can apply again", async () => {
    const id = await freshProduct();
    // A protocol-relative image, as shop pages do publish, and a name
    // longer than a product's.
    const page: ExtractedProduct = {
      imageUrl: "//cdn.example.com/tee.jpg",
      name: "n".repeat(121),
      brand: "Janji",
      weight: "light",
    };

    const report = await applyExtraction(db(), id, page, "og");

    expect(report.filled).toContain("weight");
    const row = await rowOf(id);
    const stored: unknown = JSON.parse(String(row.extracted));
    expect(stored).toMatchObject({
      found: { brand: "Janji", weight: "light" },
    });
    expect(JSON.stringify(stored)).not.toContain("cdn.example.com");
    expect(JSON.stringify(stored)).not.toContain("n".repeat(121));
    expect(hasWrittenSpecs(row.extracted)).toBe(true);

    // The ledger reads back, so a second pass writes rather than throwing.
    await expect(
      applyExtraction(db(), id, { fabric: "merino" }, "og"),
    ).resolves.toMatchObject({ filled: ["fabric"] });
  });
});
