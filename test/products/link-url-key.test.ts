import { describe, expect, it } from "vitest";

import { urlKey } from "../../src/modules/products/links/url-key";

/**
 * `urlKey` beyond the https links the backfill keeps (its SQL twin is held
 * to it in `link-backfill.test.ts`): a read or a drop can name a page by
 * an http link, and only a leading scheme or `www.` is taken off.
 */
describe("urlKey", () => {
  it("takes an http link's scheme off as an https one's", () => {
    // Built from its scheme: a lint fixer rewrites a written-out one to https.
    const http = ["http", "//www.Shop.example/p/Tee/"].join(":");
    expect(urlKey(http)).toBe("shop.example/p/tee");
    expect(urlKey("https://www.shop.example/p/tee")).toBe("shop.example/p/tee");
  });

  it("keeps a scheme or a www. that is not at the start", () => {
    expect(urlKey("shop.example/go/https://brand.example/p")).toBe(
      "shop.example/go/https://brand.example/p",
    );
    expect(urlKey("https://shop.example/p/www.tee")).toBe(
      "shop.example/p/www.tee",
    );
  });
});
