import { describe, expect, it } from "vitest";

import { isHomeLanding } from "../../src/modules/enrichment/home-landing";

/**
 * Where a fetch landed, read as a shop's home page or not (owner,
 * 2026-12-01, on #1420): a product the shop no longer sells is sent there.
 */
describe("isHomeLanding", () => {
  it.each([
    "https://shop.example.com/",
    "https://shop.example.com",
    "https://shop.example.com/?country=US",
    "https://shop.example.com/#top",
    "https://shop.example.com/en",
    "https://shop.example.com/en/",
    "https://shop.example.com/en-us",
    "https://shop.example.com/en_GB/",
    "https://shop.example.com/EN-US/",
    "https://shop.example.com/ca/en/",
    "https://other.example/",
  ])("reads %s as a home page", (url) => {
    expect(isHomeLanding(url)).toBe(true);
  });

  it.each([
    "https://shop.example.com/products/tee",
    "https://shop.example.com/en-us/products/tee",
    "https://shop.example.com/products/en",
    "https://shop.example.com/en/products",
    "https://shop.example.com/ca/en/us",
    "https://shop.example.com/eng",
    "https://shop.example.com/e",
    "https://shop.example.com/en-usa",
    "https://shop.example.com/en-u",
    "https://shop.example.com/en.us",
    "https://shop.example.com/collections",
  ])("reads %s as somewhere else", (url) => {
    expect(isHomeLanding(url)).toBe(false);
  });
});
