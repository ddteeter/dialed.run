import { describe, expect, it } from "vitest";

import { isCheckableToken } from "../../src/lib/turnstile-token";

/**
 * A token Cloudflare could accept: present, not empty, and no longer than
 * its documented 2,048 characters. Anything else is refused where it
 * arrives, with no call out.
 */
describe("isCheckableToken", () => {
  it.each([
    ["no token", undefined, false],
    ["an empty one", "", false],
    ["one character", "a", true],
    ["exactly the cap", "a".repeat(2048), true],
    ["one past the cap", "a".repeat(2049), false],
  ])("answers %s", (_, token, isCheckable) => {
    expect(isCheckableToken(token)).toBe(isCheckable);
  });
});
