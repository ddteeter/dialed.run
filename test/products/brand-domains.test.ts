import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { brandDomains, brands } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { domainOf } from "../../src/lib/domain";
import { normalizeIdentity } from "../../src/lib/normalize";
import { BRAND_DOMAINS } from "../../src/modules/products/brand-domains";
import { CURATED_BRANDS } from "../../src/modules/products/seed-brands";

/**
 * The seeded `brand_domains` rows are the data file's, row for row: the
 * migration was generated from `BRAND_DOMAINS`, and a domain added to one
 * and not the other is caught here.
 */
describe("the brand_domains seed", () => {
  it("holds every listed domain under its brand, and nothing else", async () => {
    const db = drizzle(env.DIALED_CORE);
    const rows = await db
      .select({
        domain: brandDomains.domain,
        brand: brands.normalized,
        addedBy: brandDomains.addedBy,
      })
      .from(brandDomains)
      .innerJoin(brands, eq(brands.id, brandDomains.brandId))
      .where(eq(brandDomains.addedBy, "seed"));
    const listed = Object.entries(BRAND_DOMAINS).flatMap(([brand, domains]) =>
      domains.map((domain) => `${domain} ${normalizeIdentity(brand)}`),
    );
    const seeded = rows.map((row) => `${row.domain} ${row.brand}`);
    expect(seeded).toHaveLength(listed.length);
    expect(new Set(seeded)).toEqual(new Set(listed));
  });

  it("lists only curated brands, each domain once, in domainOf's form", () => {
    const curated = new Set(CURATED_BRANDS);
    const domains = Object.values(BRAND_DOMAINS).flat();
    expect(
      Object.keys(BRAND_DOMAINS).filter((brand) => !curated.has(brand)),
    ).toEqual([]);
    expect(new Set(domains).size).toBe(domains.length);
    expect(
      domains.filter((domain) => domainOf(`https://${domain}/`) !== domain),
    ).toEqual([]);
  });
});
