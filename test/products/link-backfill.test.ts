import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { products, productLinks } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { domainOf } from "../../src/lib/domain";
import { newUlid } from "../../src/lib/ids";
import { urlKey } from "../../src/modules/products/links";

/**
 * The migration that added `product_links` backfilled it from
 * `products.source_url`, computing `urlKey` and `domainOf` in SQL. The two
 * must agree, or a link saved again later would be a second row for one
 * page. Here the migration's own statement runs again over links shaped
 * every way a stored link can be, and each row is held to the functions.
 */
const migrations: Record<string, string> = import.meta.glob(
  "../../src/db/migrations/core/*_add_product_links_codes_and_match_decisions.sql",
  { query: "?raw", import: "default", eager: true },
);

function backfillStatement(): string {
  const [sql] = Object.values(migrations);
  const statement = String(sql)
    .split("--> statement-breakpoint")
    .find((part) =>
      part.includes("INSERT OR IGNORE INTO `product_links` (`id`"),
    );
  if (statement === undefined) throw new Error("no backfill statement");
  return statement;
}

const LINKS = [
  "https://www.tracksmith.com/products/m-van-cortlandt-tee",
  "https://tracksmith.com/products/m-van-cortlandt-tee/",
  "https://Shop.Example.COM/Products/Tee?variant=123#reviews",
  "https://example.com/p/tee#top?x=1",
  "https://example.com/p/tee?x=1#top",
  "https://www.example.co.uk:8443/en-gb/p/tee",
  "https://eu.patagonia.com/gb/en/product/houdini/24142.html",
  "https://example.com/",
  "https://example.com",
  "https://example.com./p/CAFÉ-Tee",
  "HTTPS://WWW.EXAMPLE.COM/P",
];

describe("the product_links backfill", () => {
  it("computes each link's key and domain as urlKey and domainOf do", async () => {
    const db = drizzle(env.DIALED_CORE);
    const ids = LINKS.map(() => newUlid());
    await db.insert(products).values(
      LINKS.map((sourceUrl, index) => ({
        id: ids[index] ?? "",
        brandId: "b",
        name: `Tee ${String(index)}`,
        normalizedName: `tee${String(index)}`,
        sourceUrl,
        createdBy: "u",
        createdAt: 1000 + index,
      })),
    );
    await env.DIALED_CORE.prepare(backfillStatement()).run();
    for (const [index, url] of LINKS.entries()) {
      const [row] = await db
        .select()
        .from(productLinks)
        .where(eq(productLinks.productId, ids[index] ?? ""));
      expect(row, url).toMatchObject({
        url,
        urlKey: urlKey(url),
        domain: domainOf(url.replace(/^HTTPS/u, "https")),
        firstSeenAt: 1000 + index,
      });
      expect(row?.readOk, url).toBeNull();
      expect(row?.pinnedAt, url).toBeNull();
    }
  });

  it("leaves a product with no link without a row", async () => {
    const db = drizzle(env.DIALED_CORE);
    const id = newUlid();
    await db.insert(products).values({
      id,
      brandId: "b",
      name: "Unlinked",
      normalizedName: "unlinked",
      createdBy: "u",
      createdAt: 1,
    });
    await env.DIALED_CORE.prepare(backfillStatement()).run();
    const rows = await db
      .select()
      .from(productLinks)
      .where(eq(productLinks.productId, id));
    expect(rows).toEqual([]);
  });
});
