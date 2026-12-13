import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import {
  productCorrections,
  products,
  productLinks,
  productSnapshots,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { domainOf } from "../../src/lib/domain";
import { newUlid } from "../../src/lib/ids";
import { urlKey } from "../../src/modules/products/links/url-key";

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

function backfillStatement(
  marker = "INSERT OR IGNORE INTO `product_links` (`id`",
): string {
  const [sql] = Object.values(migrations);
  const statement = String(sql)
    .split("--> statement-breakpoint")
    .find((part) => part.includes(marker));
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
  "https://shop.example.com/p/www.tee",
  "HTTPS://WWW.EXAMPLE.COM/P",
];

describe("the product_links backfill", () => {
  it("computes each link's key and domain as urlKey and domainOf do", async () => {
    const db = drizzle(env.DIALED_CORE);
    const ids = LINKS.map(() => newUlid());
    // A row at a time: the links together pass D1's hundred bound values.
    for (const [index, sourceUrl] of LINKS.entries()) {
      await db.insert(products).values({
        id: ids[index] ?? "",
        brandId: "b",
        name: `Tee ${String(index)}`,
        normalizedName: `tee${String(index)}`,
        sourceUrl,
        createdBy: "u",
        createdAt: 1000 + index,
      });
    }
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
      expect(row?.lastReadAt, url).toBeNull();
      expect(row?.pinnedAt, url).toBeNull();
    }
  });

  it("keeps no row for a link whose authority holds a backslash or an @, which domainOf reads as another host", async () => {
    const db = drizzle(env.DIALED_CORE);
    const odd = [
      "https://shop.example\\.brand.example/p",
      "https://brand.example@shop.example/p",
    ];
    const ids = odd.map(() => newUlid());
    await db.insert(products).values(
      odd.map((sourceUrl, index) => ({
        id: ids[index] ?? "",
        brandId: "b",
        name: `Odd ${String(index)}`,
        normalizedName: `odd${String(index)}`,
        sourceUrl,
        createdBy: "u",
        createdAt: 1,
      })),
    );
    await env.DIALED_CORE.prepare(backfillStatement()).run();
    for (const [index, url] of odd.entries()) {
      // A URL parser ends the host at the backslash, and starts it after
      // the `@`: the page is the shop's, not the brand's.
      expect(domainOf(url), url).toBe("shop.example");
      const rows = await db
        .select({ domain: productLinks.domain })
        .from(productLinks)
        .where(eq(productLinks.productId, ids[index] ?? ""));
      expect(rows, url).toEqual([]);
    }
  });

  it("keeps no row for a link that is not https, or whose host a URL parser reads otherwise", async () => {
    const db = drizzle(env.DIALED_CORE);
    const others = [
      // Built from its scheme: a lint fixer rewrites a written-out one to https.
      ["http", "//example.com/p"].join(":"),
      "https://1.2.3/p",
      "https://example.com:65536/p",
      "https://example.com:x/p",
      "https://shop_one.example.com/p",
      "https://xn--bcher-kva.example/p",
      "https:///example.com/p",
    ];
    const ids = others.map(() => newUlid());
    await db.insert(products).values(
      others.map((sourceUrl, index) => ({
        id: ids[index] ?? "",
        brandId: "b",
        name: `Other ${String(index)}`,
        normalizedName: `other${String(index)}`,
        sourceUrl,
        createdBy: "u",
        createdAt: 1,
      })),
    );
    await env.DIALED_CORE.prepare(backfillStatement()).run();
    for (const [index, url] of others.entries()) {
      const rows = await db
        .select({ domain: productLinks.domain })
        .from(productLinks)
        .where(eq(productLinks.productId, ids[index] ?? ""));
      expect(rows, url).toEqual([]);
    }
  });

  it("marks the link of a product whose enrichment is done as read, at its newest snapshot or else its creation", async () => {
    const db = drizzle(env.DIALED_CORE);
    const product = async (
      extractionStatus: "done" | "pending",
      createdAt: number,
    ) => {
      const id = newUlid();
      await db.insert(products).values({
        id,
        brandId: "b",
        name: `Read ${id}`,
        normalizedName: `read ${id}`,
        sourceUrl: `https://example.com/p/${id.toLowerCase()}`,
        extractionStatus,
        createdBy: "u",
        createdAt,
      });
      return id;
    };
    const snapshotted = await product("done", 100);
    await db.insert(productSnapshots).values(
      [2_000_999, 5_000_999].map((fetchedAt) => ({
        id: newUlid(),
        productId: snapshotted,
        url: "https://example.com/p",
        r2Key: `products/${snapshotted}/snapshot-${String(fetchedAt)}.html`,
        rung: "jsonld" as const,
        fetchedAt,
      })),
    );
    const unsnapshotted = await product("done", 200);
    const pending = await product("pending", 300);
    await env.DIALED_CORE.prepare(backfillStatement()).run();
    const readAt = async (productId: string) => {
      const [row] = await db
        .select({ at: productLinks.lastReadAt, ok: productLinks.readOk })
        .from(productLinks)
        .where(eq(productLinks.productId, productId));
      return row;
    };
    // Snapshot times are milliseconds; a link's read is seconds.
    const snapshottedRead = await readAt(snapshotted);
    expect(snapshottedRead?.at).toBe(5000);
    expect(snapshottedRead?.ok).toBeNull();
    const unsnapshottedRead = await readAt(unsnapshotted);
    expect(unsnapshottedRead?.at).toBe(200);
    expect(unsnapshottedRead?.ok).toBeNull();
    const pendingRead = await readAt(pending);
    expect(pendingRead?.at).toBeNull();
    expect(pendingRead?.ok).toBeNull();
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

async function productNamed(name: string): Promise<string> {
  const id = newUlid();
  await drizzle(env.DIALED_CORE)
    .insert(products)
    .values({
      id,
      brandId: "b",
      name,
      normalizedName: `${name.toLowerCase()} ${id}`,
      createdBy: "u",
      createdAt: 1,
    });
  return id;
}

async function correction(
  productId: string,
  field: "name" | "weight",
  status: "applied" | "waiting" | "declined",
  createdAt: number,
  decidedAt?: number,
): Promise<void> {
  await drizzle(env.DIALED_CORE).insert(productCorrections).values({
    id: newUlid(),
    userId: newUlid(),
    garmentId: newUlid(),
    productId,
    field,
    value: "x",
    status,
    idempotencyKey: newUlid(),
    createdAt,
    decidedAt,
  });
}

async function lockOf(productId: string) {
  const [row] = await drizzle(env.DIALED_CORE)
    .select({ at: products.nameCorrectedAt })
    .from(products)
    .where(eq(products.id, productId));
  return row?.at;
}

/**
 * The same migration locked every name the Desk had already corrected
 * (design 364 §3): `name_corrected_at` is when its last applied name
 * correction was decided, or filed where no decision time was kept.
 */
describe("the name_corrected_at backfill", () => {
  it("takes the newest applied name correction's decision, or its filing without one", async () => {
    const decided = await productNamed("Decided");
    await correction(decided, "name", "applied", 100, 500);
    await correction(decided, "name", "applied", 300, 400);
    const undecided = await productNamed("Undecided");
    await correction(undecided, "name", "applied", 700);
    await correction(undecided, "name", "applied", 200, 600);
    await env.DIALED_CORE.prepare(
      backfillStatement("SET `name_corrected_at`"),
    ).run();
    expect(await lockOf(decided)).toBe(500);
    expect(await lockOf(undecided)).toBe(700);
  });

  it("leaves a product unlocked with only another field's, or no applied, name correction", async () => {
    const other = await productNamed("Other");
    await correction(other, "weight", "applied", 100, 200);
    await correction(other, "name", "waiting", 300);
    await correction(other, "name", "declined", 400, 500);
    const none = await productNamed("None");
    await env.DIALED_CORE.prepare(
      backfillStatement("SET `name_corrected_at`"),
    ).run();
    expect(await lockOf(other)).toBeNull();
    expect(await lockOf(none)).toBeNull();
  });
});
