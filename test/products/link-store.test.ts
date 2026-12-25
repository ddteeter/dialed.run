import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { brandDomains, productLinks, products } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  addProductLink,
  brandDomainsOf,
  brandOfDomain,
  dropProductLink,
  isReadsPick,
  pinLinkWhere,
  recordLinkRead,
} from "../../src/modules/products/links";
import { BRAND_DOMAINS } from "../../src/modules/products/brand-domains";
import {
  BRAND_DOMAIN_LABELS,
  linkRolesOf,
  MAX_LINKS_PER_PRODUCT,
} from "../../src/modules/products/links/store";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";
import { beforeNextWrite } from "../before-write-batch";

function db() {
  return primaryCoreDb();
}

/**
A brand with its own domain, and a product of it with no link yet.
*/
async function productOfBrand() {
  const domain = `brand-${newUlid().toLowerCase()}.com`;
  const client = db();
  const brand = await createOrGetBrand(client, `Brand ${newUlid()}`);
  await client.insert(brandDomains).values({
    domain,
    brandId: brand.id,
    addedBy: "seed",
    createdAt: 1,
  });
  const product = await createOrGetProduct(client, {
    brandId: brand.id,
    name: "Session Tee",
    createdBy: "u",
  });
  return { brand, product, domain };
}

async function sourceOf(productId: string) {
  const [row] = await db()
    .select({ sourceUrl: products.sourceUrl })
    .from(products)
    .where(eq(products.id, productId));
  return row?.sourceUrl;
}

async function linksOf(productId: string) {
  return db()
    .select()
    .from(productLinks)
    .where(eq(productLinks.productId, productId));
}

describe("product links: adding", () => {
  it("keeps a link once per page, however it was pasted", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://shop.com/p/tee?v=1", 10);
    await addProductLink(client, product, "https://www.shop.com/p/tee/#x", 20);
    const rows = await linksOf(product.id);
    expect(rows).toEqual([
      expect.objectContaining({
        url: "https://shop.com/p/tee?v=1",
        urlKey: "shop.com/p/tee",
        domain: "shop.com",
        firstSeenAt: 10,
      }),
    ]);
    expect(rows[0]?.readOk).toBeNull();
  });

  it("keeps no more than the cap, and still answers the pick", async () => {
    const { product } = await productOfBrand();
    const client = db();
    for (let index = 0; index <= MAX_LINKS_PER_PRODUCT; index += 1) {
      await addProductLink(
        client,
        product,
        `https://shop.com/p/${String(index)}`,
        index,
      );
    }
    expect(await linksOf(product.id)).toHaveLength(MAX_LINKS_PER_PRODUCT);
    expect(MAX_LINKS_PER_PRODUCT).toBe(10);
    expect(await sourceOf(product.id)).toBe("https://shop.com/p/0");
  });

  it("keeps no link with no https domain, and says what the product reads", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://shop.com/p/a", 1);
    const answer = await addProductLink(client, product, "shop.com/p", 2);
    expect(answer).toBe("https://shop.com/p/a");
    expect(await linksOf(product.id)).toHaveLength(1);
  });

  it("answers no source_url for a product that is not there", async () => {
    const missing = { id: "no-such-product", brandId: "no-such-brand" };
    expect(
      await addProductLink(db(), missing, "not a link", 1),
    ).toBeUndefined();
  });

  it("sets source_url to the oldest link until one is read", async () => {
    const { product } = await productOfBrand();
    const client = db();
    const first = await addProductLink(
      client,
      product,
      "https://shop.com/p",
      1,
    );
    const second = await addProductLink(
      client,
      product,
      "https://other.com/p",
      2,
    );
    expect(first).toBe("https://shop.com/p");
    expect(second).toBe("https://shop.com/p");
    expect(await sourceOf(product.id)).toBe("https://shop.com/p");
  });

  it("moves source_url to a brand link as it arrives, to be read (design 364 §3)", async () => {
    const { product, domain } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://shop.com/p", 1);
    await recordLinkRead(
      client,
      product,
      "https://shop.com/p",
      { ok: true },
      2,
    );
    const moved = await addProductLink(
      client,
      product,
      `https://${domain}/p`,
      3,
    );
    expect(moved).toBe(`https://${domain}/p`);
    // A brand page that will not read gives the pick back.
    await recordLinkRead(
      client,
      product,
      `https://${domain}/p`,
      { ok: false },
      4,
    );
    expect(await sourceOf(product.id)).toBe("https://shop.com/p");
  });
});

describe("product links: reads", () => {
  it("moves source_url to the brand's link once it reads OK", async () => {
    const { product, domain } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://shop.com/p", 1);
    await addProductLink(client, product, `https://${domain}/p`, 2);
    await recordLinkRead(
      client,
      product,
      "https://shop.com/p",
      { ok: true },
      5,
    );
    // Unread, the brand's link is already what the product reads.
    expect(await sourceOf(product.id)).toBe(`https://${domain}/p`);
    await recordLinkRead(
      client,
      product,
      `https://www.${domain}/p/`,
      { ok: true, availability: "out_of_stock" },
      6,
    );
    expect(await sourceOf(product.id)).toBe(`https://${domain}/p`);
    const roles = await linkRolesOf(client, product);
    expect(roles.reads?.url).toBe(`https://${domain}/p`);
    expect(roles.shows?.url).toBe("https://shop.com/p");
    expect(roles.reads).toMatchObject({
      readOk: true,
      lastReadAt: 6,
      availability: "out_of_stock",
    });
  });

  it("clears what a read said of a page's offers when the next read says nothing", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://shop.com/p", 1);
    await recordLinkRead(
      client,
      product,
      "https://shop.com/p",
      {
        ok: true,
        availability: "in_stock",
      },
      2,
    );
    await recordLinkRead(
      client,
      product,
      "https://shop.com/p",
      { ok: false },
      3,
    );
    const [row] = await linksOf(product.id);
    expect(row).toMatchObject({ readOk: false, lastReadAt: 3 });
    expect(row?.availability).toBeNull();
  });

  it("lets go of a link, and the next one takes over or there is none", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://a.com/p", 1);
    await addProductLink(client, product, "https://b.com/p", 2);
    await dropProductLink(client, product, "https://www.a.com/p?x=1");
    expect(await sourceOf(product.id)).toBe("https://b.com/p");
    await dropProductLink(client, product, "https://b.com/p");
    expect(await sourceOf(product.id)).toBeNull();
    expect(await linksOf(product.id)).toEqual([]);
  });

  it("drops only that product's row for the page", async () => {
    const one = await productOfBrand();
    const two = await productOfBrand();
    const client = db();
    await addProductLink(client, one.product, "https://a.com/p", 1);
    await addProductLink(client, two.product, "https://a.com/p", 1);
    await dropProductLink(client, one.product, "https://a.com/p");
    expect(await linksOf(two.product.id)).toHaveLength(1);
  });
});

/**
The Desk's pin of a link, as one statement that always lands.
*/
function pinOf(productId: string, url: string, now: number) {
  const pin = pinLinkWhere(db(), productId, url, sql`1 = 1`, now);
  if (pin === undefined) throw new Error(`no domain: ${url}`);
  return pin;
}

describe("product links: a pick made stale (design 364 §2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["a link it did not have", "https://desk.example/p"],
    ["a link it had", "https://b.example/p"],
  ])(
    "leaves a Desk pin of %s that lands between the read and the write",
    async (_, pinned) => {
      const { product } = await productOfBrand();
      const client = db();
      await addProductLink(client, product, "https://a.example/p", 1);
      await addProductLink(client, product, "https://b.example/p", 2);
      expect(await sourceOf(product.id)).toBe("https://a.example/p");
      // The Desk applies the link and sets `source_url` in one batch, after
      // this follow read the links and before it writes its pick.
      const desk = beforeNextWrite(() =>
        client.batch([
          client
            .update(products)
            .set({ sourceUrl: pinned })
            .where(eq(products.id, product.id)),
          pinOf(product.id, pinned, 3),
        ]),
      );
      // No domain: nothing is kept, so the follow's write is the first.
      const answer = await addProductLink(client, product, "not a link", 3);
      expect(desk.fired()).toBe(true);
      expect(answer).toBe(pinned);
      expect(await sourceOf(product.id)).toBe(pinned);
    },
  );

  it("follows a pin made since a link was last written", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://a.example/p", 1);
    await pinOf(product.id, "https://b.example/p", 100);
    // A read stamped before the pin: the pin is still the links' last mark.
    await recordLinkRead(
      client,
      product,
      "https://a.example/p",
      { ok: true },
      50,
    );
    expect(await sourceOf(product.id)).toBe("https://b.example/p");
  });

  it("follows a pin of a link it had, made since the links were last written", async () => {
    const { product } = await productOfBrand();
    const client = db();
    await addProductLink(client, product, "https://a.example/p", 1);
    await addProductLink(client, product, "https://b.example/p", 2);
    // The pin is the links' last mark, on a row first seen long before it.
    await pinOf(product.id, "https://b.example/p", 100);
    expect(await sourceOf(product.id)).toBe("https://a.example/p");
    await recordLinkRead(
      client,
      product,
      "https://a.example/p",
      { ok: true },
      50,
    );
    expect(await sourceOf(product.id)).toBe("https://b.example/p");
  });
});

describe("product links: pinLinkWhere", () => {
  it("makes no statement for a link with no https domain", () => {
    expect(
      pinLinkWhere(db(), "p", "shop.example/p", sql`1 = 1`, 1),
    ).toBeUndefined();
    expect(
      pinLinkWhere(db(), "p", "https://shop.example/p", sql`1 = 1`, 1),
    ).toBeDefined();
  });
});

describe("product links: brand domains", () => {
  it("reads a brand's own domains and no other brand's", async () => {
    const one = await productOfBrand();
    await productOfBrand();
    expect(await brandDomainsOf(db(), one.brand.id)).toEqual(
      new Set([one.domain]),
    );
  });
});

describe("createOrGetProduct and its links", () => {
  it("keeps a second runner's link without moving what the product reads", async () => {
    const { brand } = await productOfBrand();
    const client = db();
    const first = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "Half Tights",
      sourceUrl: "https://shop.com/half-tights",
      createdBy: "u1",
    });
    // Seen earlier: two saves in one millisecond have no order.
    await client.update(productLinks).set({ firstSeenAt: 1 });
    const second = await createOrGetProduct(client, {
      brandId: brand.id,
      name: "half tights",
      sourceUrl: "https://other.com/half-tights",
      createdBy: "u2",
    });
    expect(second.id).toBe(first.id);
    expect(first.sourceUrl).toBe("https://shop.com/half-tights");
    expect(second.sourceUrl).toBe("https://shop.com/half-tights");
    const links = await linksOf(first.id);
    expect(new Set(links.map((row) => row.domain))).toEqual(
      new Set(["other.com", "shop.com"]),
    );
  });

  it("gives a product made with no link its first one later", async () => {
    const { product } = await productOfBrand();
    expect(product.sourceUrl).toBeNull();
    const again = await createOrGetProduct(db(), {
      brandId: product.brandId,
      name: product.name,
      sourceUrl: "https://shop.com/tee",
      createdBy: "u2",
    });
    expect(again.sourceUrl).toBe("https://shop.com/tee");
    expect(await sourceOf(product.id)).toBe("https://shop.com/tee");
  });
});

/**
`count` labels of a host, each `prefix` and its index.
*/
function labels(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => prefix + String(index));
}

describe("brandOfDomain", () => {
  it("finds the brand of a domain on its list, or of one it sits under", async () => {
    const { brand, domain } = await productOfBrand();
    expect(await brandOfDomain(db(), domain)).toEqual({
      id: brand.id,
      name: brand.name,
    });
    expect(await brandOfDomain(db(), `eu.shop.${domain}`)).toEqual({
      id: brand.id,
      name: brand.name,
    });
    expect(await brandOfDomain(db(), `not${domain}`)).toBeUndefined();
  });

  it("finds a brand from a host with many labels by its last ones", async () => {
    const { brand, domain } = await productOfBrand();
    const deep = `${"a.".repeat(150)}eu.${domain}`;
    expect(await brandOfDomain(db(), deep)).toEqual({
      id: brand.id,
      name: brand.name,
    });
  });

  it("answers no brand for a host of 150 labels, without an error", async () => {
    const host = [...labels("l", 149), "example"].join(".");
    expect(host.split(".")).toHaveLength(150);
    expect(await brandOfDomain(db(), host)).toBeUndefined();
  });

  it("looks up at most its last BRAND_DOMAIN_LABELS labels, which hold every curated domain with room for a subdomain", async () => {
    const { brand, domain } = await productOfBrand();
    const other = await createOrGetBrand(db(), `Brand ${newUlid()}`);
    // Another brand lists a subdomain of BRAND_DOMAIN_LABELS labels, and
    // one of a label more.
    const atLimit = `${labels("s", BRAND_DOMAIN_LABELS - 2).join(".")}.${domain}`;
    const pastLimit = `${labels("s", BRAND_DOMAIN_LABELS - 1).join(".")}.${domain}`;
    for (const listed of [atLimit, pastLimit]) {
      await db().insert(brandDomains).values({
        domain: listed,
        brandId: other.id,
        addedBy: "seed",
        createdAt: 1,
      });
    }
    expect(await brandOfDomain(db(), `x.${atLimit}`)).toEqual({
      id: other.id,
      name: other.name,
    });
    // Past the lookup, the nearest listed domain within it is the brand's.
    expect(await brandOfDomain(db(), pastLimit)).toEqual({
      id: brand.id,
      name: brand.name,
    });
    const longest = Math.max(
      ...Object.values(BRAND_DOMAINS)
        .flat()
        .map((listed) => listed.split(".").length),
    );
    expect(BRAND_DOMAIN_LABELS).toBeGreaterThan(longest);
  });

  it("takes the nearest listed domain when two brands list a host and its parent", async () => {
    const parent = await productOfBrand();
    const child = await createOrGetBrand(db(), `Brand ${newUlid()}`);
    await db()
      .insert(brandDomains)
      .values({
        domain: `kids.${parent.domain}`,
        brandId: child.id,
        addedBy: "seed",
        createdAt: 1,
      });
    expect(await brandOfDomain(db(), `www.kids.${parent.domain}`)).toEqual({
      id: child.id,
      name: child.name,
    });
    expect(await brandOfDomain(db(), `www.${parent.domain}`)).toEqual({
      id: parent.brand.id,
      name: parent.brand.name,
    });
  });
});

describe("isReadsPick", () => {
  it("is the product's reads pick, compared as links are kept", async () => {
    const { product, domain } = await productOfBrand();
    await addProductLink(db(), product, "https://shop.example/tee", 1);
    await addProductLink(db(), product, `https://${domain}/tee/`, 2);
    await recordLinkRead(db(), product, `https://${domain}/tee/`, { ok: true });
    expect(
      await isReadsPick(db(), product.id, `https://www.${domain}/tee?ref=x`),
    ).toBe(true);
    expect(
      await isReadsPick(db(), product.id, "https://shop.example/tee"),
    ).toBe(false);
  });

  it("is no pick for a product with no links, or none at all", async () => {
    const { product } = await productOfBrand();
    expect(
      await isReadsPick(db(), product.id, "https://shop.example/tee"),
    ).toBe(false);
    expect(
      await isReadsPick(db(), "no-such-product", "https://shop.example/tee"),
    ).toBe(false);
  });
});
