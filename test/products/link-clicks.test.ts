import { describe, expect, it } from "vitest";

import {
  isCountedOpen,
  linkOpenPoint,
} from "../../src/modules/products/links/clicks";

/**
 * Which opens of a product link count (design 364, #1680), and the point
 * one writes. That `/out` writes it is observed through `/out`
 * (`test/closet/link-out.test.ts`); the rollup that counts the points, in
 * `test/products/opens-rollup.test.ts`.
 */
const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Safari/605.1.15";

function request(headers: Record<string, string>, method = "GET"): Request {
  return new Request("https://dialed.run/out/g_x", { method, headers });
}

describe("isCountedOpen", () => {
  it("counts a person's GET from a browser", () => {
    expect(isCountedOpen(request({ "user-agent": BROWSER }))).toBe(true);
  });

  // One word of the reader list each, so each word is needed.
  it.each([
    "Googlebot/2.1",
    "SomeCrawler/1.0",
    "Baiduspider",
    "Yahoo! Slurp",
    "FacebookExternalHit/1.1",
    "Slack-ImgProxy",
    "Discord/1.0",
    "WhatsApp/2.24",
    "Telegram/1.0",
    "LinkedIn/1.0",
    "Twitter/1.0",
    "Link Preview/1.0",
  ])("does not count a reader: %s", (agent) => {
    expect(isCountedOpen(request({ "user-agent": agent }))).toBe(false);
  });

  it("does not count a request with no user agent", () => {
    expect(isCountedOpen(request({}))).toBe(false);
  });

  it.each([
    ["sec-purpose", "prefetch;prerender"],
    ["purpose", "prefetch"],
  ])("does not count a prefetch named in %s", (header, value) => {
    expect(
      isCountedOpen(request({ "user-agent": BROWSER, [header]: value })),
    ).toBe(false);
  });

  it("counts a request whose purpose is something else", () => {
    expect(
      isCountedOpen(request({ "user-agent": BROWSER, "sec-purpose": "x" })),
    ).toBe(true);
  });

  it("does not count a HEAD", () => {
    expect(isCountedOpen(request({ "user-agent": BROWSER }, "HEAD"))).toBe(
      false,
    );
  });
});

describe("linkOpenPoint", () => {
  it("holds the garment and the product, and nothing about who opened it", () => {
    // Exactly these keys: no viewer, address, browser, referrer or URL.
    expect(
      linkOpenPoint({ garmentId: "01GARMENT", productId: "01PRODUCT" }),
    ).toStrictEqual({
      indexes: ["01PRODUCT"],
      blobs: ["01GARMENT", "01PRODUCT"],
    });
  });
});
