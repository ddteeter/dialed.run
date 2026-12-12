import { describe, expect, it } from "vitest";

import { isModuleLoadFailure } from "../../src/lib/import-failure";

describe("isModuleLoadFailure", () => {
  it.each([
    // Chromium
    "Failed to fetch dynamically imported module: https://app.dialed.run/assets/signup-Ab12.js",
    // Firefox
    "error loading dynamically imported module: https://app.dialed.run/assets/signup-Ab12.js",
    // WebKit, as Safari 26.3 said it at the first deploy
    "Importing a module script failed.",
  ])("knows %s", (message) => {
    expect(isModuleLoadFailure(new TypeError(message))).toBe(true);
  });

  it("is not fooled by a fetch that failed", () => {
    // The TypeError a dropped connection throws, which stays "network".
    expect(isModuleLoadFailure(new TypeError("Failed to fetch"))).toBe(false);
    expect(isModuleLoadFailure(new TypeError("Load failed"))).toBe(false);
  });

  it("reads the opening, not a mention further in", () => {
    expect(
      isModuleLoadFailure(
        new Error("Our end failed: Importing a module script failed"),
      ),
    ).toBe(false);
  });

  it("is false for anything without a message", () => {
    expect(isModuleLoadFailure(undefined)).toBe(false);
    expect(isModuleLoadFailure("Importing a module script failed")).toBe(false);
    expect(isModuleLoadFailure({ message: 7 })).toBe(false);
  });
});

describe("a failed import's message", () => {
  it("is read up to 4,096 characters, and nothing longer is one", () => {
    const longest = "Importing a module script failed".padEnd(4096, ".");
    expect(isModuleLoadFailure(new TypeError(longest))).toBe(true);
    expect(isModuleLoadFailure(new TypeError(`${longest}.`))).toBe(false);
  });
});
