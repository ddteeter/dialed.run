import { describe, expect, it } from "vitest";

import {
  isCountedOpen,
  openDayOf,
} from "../../src/modules/products/links/clicks";

/**
 * Which opens of a product link count (design 364, #1680), and the day a
 * count falls on. The count itself is observed through `/out`
 * (`test/closet/link-out.test.ts`).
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

describe("openDayOf", () => {
  it("is the UTC day, whatever the hour", () => {
    expect(openDayOf(Date.UTC(2026, 11, 12, 23, 59, 59) / 1000)).toBe(
      "2026-12-12",
    );
    expect(openDayOf(Date.UTC(2026, 11, 13, 0, 0, 0) / 1000)).toBe(
      "2026-12-13",
    );
  });
});
