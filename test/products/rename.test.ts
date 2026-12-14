import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  brandDomains,
  productCorrections,
  productMatchDecisions,
  products,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { takeBrandName } from "../../src/modules/products/matching";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";
import { uniqueBrandName } from "./unique-brand";

function db() {
  return primaryCoreDb();
}

async function brandAt(...names: string[]) {
  const brand = await createOrGetBrand(db(), uniqueBrandName());
  const domain = `${newUlid().toLowerCase()}.example`;
  await db()
    .insert(brandDomains)
    .values({ domain, brandId: brand.id, addedBy: "test", createdAt: 1 });
  const ids: string[] = [];
  for (const name of names) {
    const made = await createOrGetProduct(db(), {
      brandId: brand.id,
      name,
      createdBy: newUlid(),
    });
    ids.push(made.id);
  }
  return { brand, domain, ids };
}

async function nameOf(productId: string) {
  const [row] = await db()
    .select({ name: products.name, normalized: products.normalizedName })
    .from(products)
    .where(eq(products.id, productId));
  return row;
}

async function logOf(brandId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.brandId, brandId));
}

describe("takeBrandName (design 364 §3)", () => {
  it("takes the name the brand's own page gives, cleaned", async () => {
    const { brand, domain, ids } = await brandAt("Rover Tee LS Men's Black");
    const [id = ""] = ids;
    expect(
      await takeBrandName(
        db(),
        id,
        `https://eu.${domain}/rover`,
        `${brand.name} Rover Long Sleeve | ${brand.name}`,
      ),
    ).toBe("renamed");
    expect(await nameOf(id)).toEqual({
      name: "Rover Long Sleeve",
      normalized: "rover long sleeve",
    });
  });

  it("logs a rename with its old and new name", async () => {
    const { brand, domain, ids } = await brandAt("Rover Tee LS Men's Black");
    const [id = ""] = ids;
    await takeBrandName(
      db(),
      id,
      `https://${domain}/rover`,
      "Rover Long Sleeve",
    );
    const [logged, ...rest] = await logOf(brand.id);
    expect(rest).toEqual([]);
    expect(logged).toMatchObject({
      path: "read",
      rule: "renamed",
      productId: id,
      candidates: "[]",
    });
    expect(JSON.parse(logged?.facts ?? "")).toEqual({
      oldName: "Rover Tee LS Men's Black",
      newName: "Rover Long Sleeve",
    });
    expect(logged?.createdAt).toBeGreaterThan(0);
    // The same page again renames nothing, and logs nothing more.
    expect(
      await takeBrandName(
        db(),
        id,
        `https://${domain}/rover`,
        "Rover Long Sleeve",
      ),
    ).toBe("same");
    expect(await logOf(brand.id)).toHaveLength(1);
  });

  it("renames nothing to a listed name, as typed or as cleaned", async () => {
    const { brand, domain, ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    const url = `https://${domain}/rover`;
    expect(await takeBrandName(db(), id, url, "Blue Waffle")).toBe("listed");
    expect(
      await takeBrandName(db(), id, url, `${brand.name} Blue Waffle | Shop`),
    ).toBe("listed");
    expect(await nameOf(id)).toMatchObject({ name: "Rover T" });
    expect(await logOf(brand.id)).toEqual([]);
  });

  it("leaves a name that is already the brand's", async () => {
    const { domain, ids } = await brandAt("Rover Tee");
    const [id = ""] = ids;
    expect(
      await takeBrandName(db(), id, `https://${domain}/rover`, "ROVER  tee"),
    ).toBe("same");
    expect(await nameOf(id)).toMatchObject({ name: "Rover Tee" });
    expect(await takeBrandName(db(), id, `https://${domain}/rover`, "™")).toBe(
      "same",
    );
  });

  it("keeps the name, and logs both products, when another has the brand's", async () => {
    const { brand, domain, ids } = await brandAt("Rover Tee", "Rover T");
    const [holder = "", wanting = ""] = ids;
    expect(
      await takeBrandName(
        db(),
        wanting,
        `https://${domain}/rover`,
        "Rover Tee",
      ),
    ).toBe("taken");
    expect(await nameOf(wanting)).toMatchObject({ name: "Rover T" });
    const [logged, ...rest] = await logOf(brand.id);
    expect(rest).toEqual([]);
    expect(logged).toMatchObject({
      path: "read",
      rule: "name_taken",
      productId: wanting,
    });
    expect(JSON.parse(logged?.facts ?? "")).toEqual({ name: "Rover Tee" });
    expect(JSON.parse(logged?.candidates ?? "")).toEqual([
      { id: holder, name: "Rover Tee" },
    ]);
    expect(logged?.createdAt).toBeGreaterThan(0);
  });

  it("keeps a name a person corrected on the Desk, and logs nothing", async () => {
    const { brand, domain, ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    await db()
      .update(products)
      .set({ nameCorrectedAt: 1 })
      .where(eq(products.id, id));
    expect(
      await takeBrandName(db(), id, `https://${domain}/rover`, "Rover Tee"),
    ).toBe("kept");
    expect(await nameOf(id)).toMatchObject({ name: "Rover T" });
    expect(await logOf(brand.id)).toEqual([]);
  });

  it("keeps the lock once the correction is purged with its filer's account", async () => {
    const { brand, domain, ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    const correctionId = newUlid();
    await db().insert(productCorrections).values({
      id: correctionId,
      userId: newUlid(),
      garmentId: newUlid(),
      productId: id,
      field: "name",
      value: "Rover T",
      status: "applied",
      idempotencyKey: newUlid(),
      createdAt: 1,
    });
    await db()
      .update(products)
      .set({ nameCorrectedAt: 1 })
      .where(eq(products.id, id));
    await db()
      .delete(productCorrections)
      .where(eq(productCorrections.id, correctionId));
    expect(
      await takeBrandName(db(), id, `https://${domain}/rover`, "Rover Tee"),
    ).toBe("kept");
    expect(await nameOf(id)).toMatchObject({ name: "Rover T" });
    expect(await logOf(brand.id)).toEqual([]);
  });

  it("renames whatever correction rows say: the lock is the product's own column", async () => {
    const { domain, ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    for (const [field, status] of [
      ["weight", "applied"],
      ["name", "waiting"],
      ["name", "applied"],
    ] as const) {
      await db().insert(productCorrections).values({
        id: newUlid(),
        userId: newUlid(),
        garmentId: newUlid(),
        productId: id,
        field,
        value: "x",
        status,
        idempotencyKey: newUlid(),
        createdAt: 1,
      });
    }
    expect(
      await takeBrandName(db(), id, `https://${domain}/rover`, "Rover Tee"),
    ).toBe("renamed");
  });

  it("takes no name from any other page", async () => {
    const { ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    const url = "https://shop.example.com/rover";
    expect(await takeBrandName(db(), id, url, "Rover Tee")).toBe("notBrand");
    expect(await takeBrandName(db(), id, "not a url", "Rover Tee")).toBe(
      "notBrand",
    );
    expect(await takeBrandName(db(), "no-such-product", url, "Rover Tee")).toBe(
      "notBrand",
    );
    expect(await nameOf(id)).toMatchObject({ name: "Rover T" });
  });

  it("takes no name from the brand's page when it says none", async () => {
    const { domain, ids } = await brandAt("Rover T");
    const [id = ""] = ids;
    expect(
      await takeBrandName(db(), id, `https://${domain}/rover`, undefined),
    ).toBe("notBrand");
  });
});

describe("takeBrandName and the gender word (design 369 §1)", () => {
  it("keeps the identity without the word: a page naming the gender is the same name", async () => {
    const { brand, domain, ids } = await brandAt("Rover Tee");
    const [id = ""] = ids;
    expect(
      await takeBrandName(
        db(),
        id,
        `https://${domain}/rover`,
        `Rover Tee | Women's | ${brand.name}`,
      ),
    ).toBe("same");
    expect(await nameOf(id)).toEqual({
      name: "Rover Tee",
      normalized: "rover tee",
    });
  });

  it("renames to the brand's name with its word, under the identity without it", async () => {
    const { domain, ids } = await brandAt("Rover Tee LS Black");
    const [id = ""] = ids;
    expect(
      await takeBrandName(
        db(),
        id,
        `https://${domain}/rover`,
        "Men's Rover Long Sleeve",
      ),
    ).toBe("renamed");
    expect(await nameOf(id)).toEqual({
      name: "Men's Rover Long Sleeve",
      normalized: "rover long sleeve",
    });
  });
});
