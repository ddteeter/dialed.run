import { describe, expect, it } from "vitest";

import {
  isFirstPartyRequest,
  isSameOriginRequest,
} from "../../src/lib/fetch-site";

/**
 * Whether the runner's own browsing caused a request (design 230), from
 * `Sec-Fetch-Site`.
 */
describe("isFirstPartyRequest", () => {
  it.each(["same-origin", "none"])("is %s, the runner's own", (site) => {
    expect(isFirstPartyRequest(new Headers({ "sec-fetch-site": site }))).toBe(
      true,
    );
  });

  it("is a request with no fetch metadata, which says nothing", () => {
    expect(isFirstPartyRequest(new Headers())).toBe(true);
  });

  it.each(["same-site", "cross-site", "", "Same-Origin", "unknown"])(
    "is not %j",
    (site) => {
      expect(isFirstPartyRequest(new Headers({ "sec-fetch-site": site }))).toBe(
        false,
      );
    },
  );
});

/**
 * Whether one of this app's pages sent a request (design 364's `/out`).
 */
describe("isSameOriginRequest", () => {
  it("is same-origin", () => {
    expect(
      isSameOriginRequest(new Headers({ "sec-fetch-site": "same-origin" })),
    ).toBe(true);
  });

  it("is a request with no fetch metadata, which says nothing", () => {
    expect(isSameOriginRequest(new Headers())).toBe(true);
  });

  it.each(["none", "same-site", "cross-site", "", "Same-Origin"])(
    "is not %j",
    (site) => {
      expect(isSameOriginRequest(new Headers({ "sec-fetch-site": site }))).toBe(
        false,
      );
    },
  );
});
