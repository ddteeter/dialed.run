import { describe, expect, it } from "vitest";

import { MAX_BYTES } from "../../src/modules/enrichment/bounds";
import {
  analyticsBlob,
  shopifyExtractor,
  TAG_MAX,
  TAGS_MAX,
  tagsGender,
} from "../../src/modules/enrichment/rungs/shopify";

const PAGE = new URL("https://shop.example.com/products/rover-half-zip");

function withProductJson(product: Record<string, unknown>): string {
  return `<html><body><script type="application/json" id="ProductJson-12345">${JSON.stringify(
    product,
  )}</script></body></html>`;
}

describe("the Shopify rung", () => {
  it("reads the theme's inline product JSON", () => {
    const html = withProductJson({
      title: "Rover Half-Zip",
      vendor: "Janji",
      product_type: "Tops",
      featured_image: "https://cdn.shopify.com/rover.jpg",
    });

    expect(shopifyExtractor.extract(PAGE, html)).toStrictEqual({
      name: "Rover Half-Zip",
      brand: "Janji",
      categoryHint: "Tops",
      imageUrl: "https://cdn.shopify.com/rover.jpg",
    });
  });

  it("falls back to the analytics blob when there is no product script", () => {
    // Newer themes drop ProductJson and leave only this. It carries vendor
    // and type but not the description, which is most of why the rung still
    // wants the other shape when it is there.
    const html = `<html><script>var meta = {"product":{"vendor":"Janji","type":"Tops"},"page":{}};</script></html>`;
    expect(shopifyExtractor.extract(PAGE, html)).toStrictEqual({
      brand: "Janji",
      categoryHint: "Tops",
    });
  });

  it("prefers the product script over the analytics blob", () => {
    // Plenty of pages carry both, and only one of them has the description.
    const html = `${withProductJson({ title: "Rover Half-Zip", vendor: "Janji" })}
      <script>var meta = {"product":{"vendor":"Wrong Vendor"}};</script>`;
    expect(shopifyExtractor.extract(PAGE, html)?.brand).toBe("Janji");
  });

  it("does not take a script merely because it has an id", () => {
    // Only `ProductJson…` is the product; a theme's other JSON islands
    // carry ids too, and the analytics blob behind them is the real answer.
    const html = `<html><script type="application/json" id="cart-data">${JSON.stringify(
      { title: "Not the product", vendor: "Wrong" },
    )}</script><script>var meta = {"product":{"vendor":"Janji"}};</script></html>`;
    expect(shopifyExtractor.extract(PAGE, html)).toStrictEqual({
      brand: "Janji",
    });
  });

  it("finds the analytics blob in a later script, not only the first", () => {
    // Themes ship many scripts before ShopifyAnalytics; the first without
    // a `var meta` must not end the search.
    const html = `<html><script>var x = 1;</script><script>var meta = {"product":{"vendor":"Janji"}};</script></html>`;
    expect(shopifyExtractor.extract(PAGE, html)?.brand).toBe("Janji");
  });

  it("takes `type` when the JSON uses that name instead", () => {
    const html = withProductJson({ title: "Rover", type: "Tops" });
    expect(shopifyExtractor.extract(PAGE, html)?.categoryHint).toBe("Tops");
  });

  it("reads no composition at all, cued or not", () => {
    // **The rung stopped reading `body_html` for a composition**
    // (2026-09-14). It was the last prose parse left after the text search
    // was retired, and it was never earning its keep: measured over 14 real
    // pages it found a composition on none, because shops put it in
    // metafields and spec panels rather than the description. What it could
    // still do was turn a sale into a fabric once the known-fibre gate came
    // off, so it went too. Composition comes from a declared `material`
    // field or from the model.
    const cued = withProductJson({
      title: "Rover Half-Zip",
      body_html: "<p>Fabric: 88% polyester, 12% elastane</p>",
    });
    const sale = withProductJson({
      title: "Rover Half-Zip",
      body_html: "<p>20% off today! Save 15% with code RUN.</p>",
    });

    for (const html of [cued, sale]) {
      const extracted = shopifyExtractor.extract(PAGE, html);
      expect(extracted?.fabricComposition).toBeUndefined();
      // Everything the rung is still for survives.
      expect(extracted?.name).toBe("Rover Half-Zip");
    }
  });

  it("survives a description with no composition at all", () => {
    const html = withProductJson({
      title: "Rover Half-Zip",
      body_html: "<p>Built for cold mornings.</p>",
    });
    expect(
      shopifyExtractor.extract(PAGE, html)?.fabricComposition,
    ).toBeUndefined();
  });

  it("steps over a malformed product script", () => {
    const html = `<html><script type="application/json" id="ProductJson-1">{ not json </script></html>`;
    expect(shopifyExtractor.extract(PAGE, html)).toBeUndefined();
  });

  it("says nothing for a page that is not Shopify", () => {
    expect(
      shopifyExtractor.extract(PAGE, "<html><body>a page</body></html>"),
    ).toBeUndefined();
  });

  it("says nothing when the product object is empty", () => {
    expect(shopifyExtractor.extract(PAGE, withProductJson({}))).toBeUndefined();
  });

  it("reads its variants' codes and stock (design 364 §4)", () => {
    const found = shopifyExtractor.extract(
      PAGE,
      withProductJson({
        title: "Rover",
        variants: [{ barcode: "036000291452", sku: "r-1", available: false }],
      }),
    );
    expect(found?.codes).toEqual([
      { kind: "gtin", code: "00036000291452" },
      { kind: "sku", code: "R-1" },
    ]);
    expect(found?.availability).toBe("out_of_stock");
  });

  it("carries no codes field for a product with none", () => {
    const found = shopifyExtractor.extract(
      PAGE,
      withProductJson({ title: "Rover" }),
    );
    expect(found).not.toHaveProperty("codes");
    expect(found).not.toHaveProperty("availability");
  });

  it("is the shopify rung", () => {
    expect(shopifyExtractor.rung).toBe("shopify");
  });

  it.each([
    ['id="ProductJson"', "no suffix on the id"],
    ['id="ProductJson-12345" data-section="main"', "attributes after the id"],
  ])("finds the product script when the tag has %s", (attributes) => {
    const html = `<html><script type="application/json" ${attributes}>${JSON.stringify(
      { title: "Rover Half-Zip" },
    )}</script></html>`;
    expect(shopifyExtractor.extract(PAGE, html)?.name).toBe("Rover Half-Zip");
  });

  it.each([
    ['var meta = {"product":{"vendor":"Janji"}};', "single spaces"],
    ['var  meta  =  {"product":{"vendor":"Janji"}};', "extra spaces"],
    ['var meta={"product":{"vendor":"Janji"}};', "no spaces"],
  ])("reads the analytics blob written with %s", (declaration) => {
    // Themes are minified to different degrees; the spacing is not a
    // convention anyone follows.
    expect(
      shopifyExtractor.extract(
        PAGE,
        `<html><script>${declaration}</script></html>`,
      )?.brand,
    ).toBe("Janji");
  });
});

describe("tagsGender: the gender a Shopify product's data names (design 369 §2)", () => {
  it("reads a tag that is a gender word", () => {
    expect(tagsGender({ tags: ["Running", "Mens"] })).toBe("men");
    expect(tagsGender({ tags: ["Women's", 7] })).toBe("women");
  });

  it("reads a comma-separated list of tags, as older themes write them", () => {
    expect(tagsGender({ tags: "running, unisex ,sale" })).toBe("unisex");
  });

  it("reads a product type led or ended by a gender word", () => {
    expect(tagsGender({ product_type: "Kids' Tops" })).toBe("kids");
    expect(tagsGender({ tags: [], product_type: "Tops - Women's" })).toBe(
      "women",
    );
  });

  it("takes a gender the tags and the type agree on", () => {
    expect(tagsGender({ tags: ["Men"], product_type: "Men's Tops" })).toBe(
      "men",
    );
  });

  it("reads none where they disagree, or name none", () => {
    expect(tagsGender({ tags: ["Men", "Women"] })).toBeUndefined();
    expect(
      tagsGender({ tags: ["Men"], product_type: "Women's Tops" }),
    ).toBeUndefined();
    expect(
      tagsGender({ tags: ["Mensa"], product_type: "Tops" }),
    ).toBeUndefined();
  });

  it("reads none from a product that is not an object, or tags of no shape", () => {
    expect(tagsGender(undefined)).toBeUndefined();
    expect(tagsGender("Mens")).toBeUndefined();
    expect(tagsGender({ tags: 4 })).toBeUndefined();
  });

  it("keeps the product type's gender when the tags are of no shape", () => {
    expect(tagsGender({ tags: 4, product_type: "Mens" })).toBe("men");
  });

  it("reads a tag as long as Shopify keeps one, and passes over a longer one", () => {
    const longest = "Mens".padEnd(TAG_MAX, " ");
    expect(tagsGender({ tags: [longest] })).toBe("men");
    expect(tagsGender({ tags: [`${longest} `] })).toBeUndefined();
    expect(
      tagsGender({ tags: [`${longest} `, "Women"], product_type: "Tops" }),
    ).toBe("women");
  });

  it("reads a list of as many tags as it takes, and none from a longer one", () => {
    const tags = Array.from({ length: TAGS_MAX }, () => "Sale");
    tags[0] = "Mens";
    expect(tagsGender({ tags })).toBe("men");
    expect(tagsGender({ tags: [...tags, "Sale"] })).toBeUndefined();
    expect(
      tagsGender({ tags: [...tags, "Sale"], product_type: "Women's Tops" }),
    ).toBe("women");
  });

  it("reads a type as long as a tag, and passes over a longer one", () => {
    const longest = "Mens".padEnd(TAG_MAX, " ");
    expect(tagsGender({ product_type: longest })).toBe("men");
    expect(tagsGender({ product_type: `${longest} ` })).toBeUndefined();
    expect(tagsGender({ tags: ["Women"], product_type: `${longest} ` })).toBe(
      "women",
    );
  });

  it("passes over a comma list's piece longer than a tag", () => {
    const longest = "Mens".padEnd(TAG_MAX, " ");
    expect(tagsGender({ tags: `Sale,${longest}` })).toBe("men");
    expect(tagsGender({ tags: `Sale,${longest} ` })).toBeUndefined();
    expect(tagsGender({ tags: `${longest} ,Women` })).toBe("women");
  });

  it("reads a long type or comma list piece as nothing, at once", () => {
    const spaces = `a${" ".repeat(100_000)}b`;
    const started = performance.now();
    expect(tagsGender({ product_type: spaces })).toBeUndefined();
    expect(tagsGender({ tags: spaces })).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("reads a comma list as long as a page, and none from a longer one", () => {
    const list = "Mens,".padEnd(MAX_BYTES, " ");
    expect(tagsGender({ tags: list })).toBe("men");
    expect(tagsGender({ tags: `${list} ` })).toBeUndefined();
  });

  it("is what the rung reads off the product JSON", () => {
    const html = withProductJson({ title: "Rover", tags: ["womens"] });
    expect(shopifyExtractor.extract(PAGE, html)?.gender).toBe("women");
    expect(
      shopifyExtractor.extract(PAGE, withProductJson({ title: "Rover" })),
    ).not.toHaveProperty("gender");
  });
});

describe("analyticsBlob: the scan for the blob's end (SA-M32)", () => {
  it("ends the blob at the first }; after its opening", () => {
    expect(analyticsBlob('var meta = {"a":{"b":1}};x = {};')).toBe(
      '{"a":{"b":1}}',
    );
    expect(analyticsBlob("var meta = {};")).toBe("{}");
  });

  it("does not take a }; from a later line", () => {
    expect(analyticsBlob('var meta = {"a":1\n};')).toBeUndefined();
  });

  it("goes on past an opening whose line never closes", () => {
    const body = 'var meta = {"broken"\nvar meta = {"product":{}};';
    expect(analyticsBlob(body)).toBe('{"product":{}}');
  });

  it("reads one unclosed line once, however many openings it holds", () => {
    // Fifty thousand openings on one half-megabyte line. Searched from each
    // opening to the line's end, this is about 10^10 steps and runs for
    // minutes; read once, it is instant.
    const line = "var meta={".repeat(50_000);
    expect(analyticsBlob(`${line}\nvar meta = {"product":{}};`)).toBe(
      '{"product":{}}',
    );
    expect(analyticsBlob(line)).toBeUndefined();
  });

  it("finds an opening in any case, and none in var metadata", () => {
    expect(analyticsBlob('VAR META = {"a":1};')).toBe('{"a":1}');
    expect(analyticsBlob('var metadata = {"a":1};')).toBeUndefined();
    expect(analyticsBlob("no blob here")).toBeUndefined();
  });

  it("reads each body from its start", () => {
    // The opening pattern is global, so a scan must not carry its place
    // from one body into the next.
    const body = 'xxxxxxxxxxxxxxxx var meta = {"a":1};';
    expect(analyticsBlob(body)).toBe('{"a":1}');
    expect(analyticsBlob('var meta = {"b":2};')).toBe('{"b":2}');
  });
});
