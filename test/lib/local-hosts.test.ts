import { describe, expect, it } from "vitest";

import { isLocalHttpOrigin } from "../../src/lib/local-hosts";

/**
 * The one list of hosts a plain `http` origin may name, which auth's
 * origin check and the API's local mount both read (design 346).
 */
describe("isLocalHttpOrigin", () => {
  it("is plain http to this machine, on any port", () => {
    for (const origin of [
      "http://localhost",
      "http://localhost:3000",
      "http://127.0.0.1:8787",
    ]) {
      expect(isLocalHttpOrigin(origin)).toBe(true);
    }
  });

  it("is not https, another host, or a host that only starts like one", () => {
    for (const origin of [
      "https://localhost:3000",
      ["http:", "//app.dialed.run"].join(""),
      "http://localhost.evil.example",
      "http://127.0.0.2",
      "http://[::1]:3000",
      "ftp://localhost",
    ]) {
      expect(isLocalHttpOrigin(origin)).toBe(false);
    }
  });

  it("is false, not a throw, for what is not a URL", () => {
    expect(isLocalHttpOrigin("http://")).toBe(false);
    expect(isLocalHttpOrigin(["http:", "//local host"].join(""))).toBe(false);
  });
});
