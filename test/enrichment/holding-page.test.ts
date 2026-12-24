import { describe, expect, it } from "vitest";

import {
  HOLDING_PAGE_MAX_TEXT,
  holdingPhrases,
  isHoldingPage,
} from "../../src/modules/enrichment/holding-page";

const URL_READ = new URL("https://shop.example.com/products/rover-tee");

function pageSaying(text: string, head = ""): string {
  return `<html><head>${head}</head><body><p>${text}</p></body></html>`;
}

function isHolding(html: string): boolean {
  return isHoldingPage(URL_READ, html);
}

describe("isHoldingPage", () => {
  it.each([
    "System maintenance is in progress.",
    "We are down for scheduled maintenance.",
    "This site is under maintenance.",
    "The shop is undergoing maintenance.",
    "We are down for maintenance.",
    "Access Denied",
    "Access to this page has been denied.",
    "Sorry, you have been blocked",
    "We noticed unusual traffic from your network.",
    "Verify you are human by completing the action below.",
    "Are you a human?",
    "Please show that you are not a robot.",
    "Pardon our interruption...",
    "Enable JavaScript and cookies to continue",
  ])("knows a page that says %j", (text) => {
    expect(isHolding(pageSaying(text))).toBe(true);
  });

  it("has a case above for each phrase, and no two alike", () => {
    expect(new Set(holdingPhrases()).size).toBe(14);
  });

  it("knows one whose title is the shop's, which the ladder reads as a name", () => {
    const head =
      '<title>Example Shop</title><meta property="og:site_name" content="Example">';
    expect(isHolding(pageSaying("System maintenance", head))).toBe(true);
  });

  it("reads the phrase across tags and line breaks", () => {
    expect(isHolding("<p>System\n   <b>maintenance</b></p>")).toBe(true);
    expect(isHolding("<h1>System</h1><p>maintenance</p>")).toBe(true);
  });

  it("leaves a client-rendered shell alone", () => {
    const shell = pageSaying("You need to enable JavaScript to run this app.");
    expect(isHolding(shell)).toBe(false);
  });

  it("leaves a thin page alone, a low-maintenance piece's included", () => {
    expect(isHolding(pageSaying("Rover Tee. Low maintenance."))).toBe(false);
  });

  it("leaves a page that declares its product as JSON-LD alone", () => {
    const product = JSON.stringify({ "@type": "Product", name: "Rover Tee" });
    const head = `<script type="application/ld+json">${product}</script>`;
    expect(isHolding(pageSaying("Access denied", head))).toBe(false);
  });

  it("leaves a page that carries Shopify's product alone", () => {
    const product = JSON.stringify({ title: "Rover Tee", vendor: "Example" });
    const head = `<script type="application/json" id="ProductJson-1">${product}</script>`;
    expect(isHolding(pageSaying("Access denied", head))).toBe(false);
  });

  it("holds at the text bound, and not one character past it", () => {
    const phrase = "access denied ";
    const atBound = phrase.padEnd(HOLDING_PAGE_MAX_TEXT, "a");
    expect(isHolding(`<p>${atBound}</p>`)).toBe(true);
    expect(isHolding(`<p>${atBound}a</p>`)).toBe(false);
  });
});
