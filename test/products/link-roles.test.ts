import { describe, expect, it } from "vitest";

import { isBrandDomain } from "../../src/modules/products/links";
import {
  linkRoles,
  type KnownLink,
} from "../../src/modules/products/links/roles";

const BRAND = new Set(["brand.com", "brand.co.uk"]);

function link(id: string, overrides: Partial<KnownLink> = {}): KnownLink {
  const domain = overrides.domain ?? "shop.com";
  return {
    id,
    url: `https://${domain}/${id}`,
    domain,
    firstSeenAt: 100,
    ...overrides,
  };
}

function picks(links: readonly KnownLink[], brand = BRAND) {
  const roles = linkRoles(links, brand);
  return { reads: roles.reads?.id, shows: roles.shows?.id };
}

describe("linkRoles", () => {
  it("has no picks for a product with no links", () => {
    expect(picks([])).toEqual({ reads: undefined, shows: undefined });
  });

  it("puts a pinned link first for both jobs, over a brand link read OK", () => {
    const links = [
      link("brand", { domain: "brand.com", readOk: true, lastReadAt: 900 }),
      link("pinned", { pinnedAt: 50, readOk: false }),
    ];
    expect(picks(links)).toEqual({ reads: "pinned", shows: "pinned" });
  });

  it.each([
    ["the earlier listed first", [10, 20]],
    ["the later listed first", [20, 10]],
  ])("takes the later of two pinned links, %s", (_, pins) => {
    const links = pins.map((pinnedAt) =>
      link(pinnedAt === 20 ? "later" : "earlier", { pinnedAt }),
    );
    expect(picks(links)).toEqual({ reads: "later", shows: "later" });
  });

  it("reads and shows the brand's link read OK, over a retailer's read later", () => {
    const links = [
      link("retail", { readOk: true, lastReadAt: 900, firstSeenAt: 10 }),
      link("brand", { domain: "brand.co.uk", readOk: true, lastReadAt: 200 }),
    ];
    expect(picks(links)).toEqual({ reads: "brand", shows: "brand" });
  });

  it("reads a brand link not yet read over a retailer's read OK, and shows the retailer's (design 364 §3)", () => {
    const links = [
      link("retail", { readOk: true, lastReadAt: 900 }),
      link("brand", { domain: "brand.com", firstSeenAt: 200 }),
    ];
    expect(picks(links)).toEqual({ reads: "brand", shows: "retail" });
  });

  it("reads the brand link read OK over one of the brand's not yet read", () => {
    const links = [
      link("unread", { domain: "brand.com", firstSeenAt: 900 }),
      link("read", { domain: "brand.co.uk", readOk: true, lastReadAt: 100 }),
    ];
    expect(picks(links).reads).toBe("read");
  });

  it("reads a retailer's link read OK when the brand's failed", () => {
    const links = [
      link("brand", { domain: "brand.com", readOk: false, lastReadAt: 900 }),
      link("retail", { readOk: true, lastReadAt: 100 }),
    ];
    expect(picks(links)).toEqual({ reads: "retail", shows: "retail" });
  });

  it("reads the retailer link read last, then the one seen last", () => {
    const links = [
      link("old-read", { readOk: true, lastReadAt: 100, firstSeenAt: 300 }),
      link("new-read", { readOk: true, lastReadAt: 200, firstSeenAt: 1 }),
    ];
    expect(picks(links).reads).toBe("new-read");
    const sameRead = [
      link("seen-first", { readOk: true, lastReadAt: 100, firstSeenAt: 1 }),
      link("seen-last", { readOk: true, lastReadAt: 100, firstSeenAt: 2 }),
    ];
    expect(picks(sameRead).reads).toBe("seen-last");
  });

  it("reads the oldest link when none has been read OK", () => {
    const links = [
      link("newer", { firstSeenAt: 200 }),
      link("older", { firstSeenAt: 100, readOk: false }),
    ];
    expect(picks(links)).toEqual({ reads: "older", shows: "older" });
  });

  it("tells two links seen at once apart by id, the same way every time", () => {
    const links = [link("b"), link("a")];
    expect(picks(links)).toEqual({ reads: "a", shows: "a" });
    expect(picks(links.toReversed())).toEqual({ reads: "a", shows: "a" });
  });

  it("shows a retailer in stock over the brand's link sold out, but still reads the brand's", () => {
    const links = [
      link("brand", {
        domain: "brand.com",
        readOk: true,
        lastReadAt: 500,
        availability: "out_of_stock",
      }),
      link("retail", {
        readOk: true,
        lastReadAt: 100,
        availability: "in_stock",
      }),
    ];
    expect(picks(links)).toEqual({ reads: "brand", shows: "retail" });
  });

  it("takes a page whose offers said nothing as not sold out", () => {
    const links = [
      link("brand", { domain: "brand.com", readOk: true }),
      link("retail", { readOk: true, availability: "in_stock", lastReadAt: 9 }),
    ];
    expect(picks(links).shows).toBe("brand");
  });

  it("shows the brand's link when every page read OK is sold out", () => {
    const links = [
      link("retail", {
        readOk: true,
        availability: "out_of_stock",
        firstSeenAt: 1,
      }),
      link("brand", {
        domain: "brand.com",
        readOk: false,
        firstSeenAt: 50,
      }),
    ];
    expect(picks(links)).toEqual({ reads: "retail", shows: "brand" });
  });

  it("shows the oldest link when there is no brand link and nothing in stock", () => {
    const links = [
      link("newer", {
        firstSeenAt: 200,
        readOk: true,
        availability: "out_of_stock",
      }),
      link("older", { firstSeenAt: 100 }),
    ];
    expect(picks(links)).toEqual({ reads: "newer", shows: "older" });
  });

  it("changes every pick when the brand's domain list changes, rewriting nothing", () => {
    const links = [
      link("retail", { readOk: true, lastReadAt: 900 }),
      link("other", { domain: "brand-eu.com", readOk: true, lastReadAt: 100 }),
    ];
    expect(picks(links)).toEqual({ reads: "retail", shows: "retail" });
    const grown = new Set([...BRAND, "brand-eu.com"]);
    expect(picks(links, grown)).toEqual({ reads: "other", shows: "other" });
    expect(links[1]?.domain).toBe("brand-eu.com");
  });
});

describe("isBrandDomain", () => {
  const list = new Set(["patagonia.com", "rab.equipment"]);

  it("takes a listed domain and any subdomain of it", () => {
    expect(isBrandDomain("patagonia.com", list)).toBe(true);
    expect(isBrandDomain("eu.patagonia.com", list)).toBe(true);
    expect(isBrandDomain("shop.eu.patagonia.com", list)).toBe(true);
    expect(isBrandDomain("rab.equipment", list)).toBe(true);
  });

  it("refuses a look-alike that only ends in the same letters", () => {
    expect(isBrandDomain("notpatagonia.com", list)).toBe(false);
    expect(isBrandDomain("patagonia.com.evil.example", list)).toBe(false);
    expect(isBrandDomain("com", list)).toBe(false);
  });

  it("makes a subdomain the brand's in linkRoles", () => {
    const links = [
      link("retail", { readOk: true, lastReadAt: 900 }),
      link("eu", { domain: "eu.patagonia.com", readOk: true, lastReadAt: 1 }),
    ];
    expect(linkRoles(links, list).reads?.id).toBe("eu");
  });
});
