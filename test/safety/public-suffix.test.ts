import { describe, expect, it } from "vitest";

import { FIELD_REFUSAL_CODE } from "../../src/lib/field-refusal";
import {
  isPublicSuffix,
  PublicSuffixError,
  publicSuffixRefusal,
} from "../../src/modules/safety/rules/public-suffix";

describe("isPublicSuffix (#1312)", () => {
  it.each([
    ["co.uk", "an ICANN suffix of two labels"],
    ["com", "a TLD"],
    ["github.io", "a private suffix"],
    ["foo.kawasaki.jp", "a wildcard's match"],
  ])("says %s is one (%s)", (site) => {
    expect(isPublicSuffix(site)).toBe(true);
  });

  it.each([
    ["example.co.uk", "a site under an ICANN suffix"],
    ["shop.github.io", "a site under a private suffix"],
    ["city.kawasaki.jp", "a wildcard's exception"],
    ["shop_one.hosting.example", "a host with an underscore"],
    ["spam.example", "a site under a TLD the list does not name"],
  ])("says %s is not (%s)", (site) => {
    expect(isPublicSuffix(site)).toBe(false);
  });
});

describe("the refusal (#1312)", () => {
  it("says the owner's sentence, naming the site", () => {
    expect(publicSuffixRefusal("co.uk")).toBe(
      "co.uk is an ending many sites share. Enter the site's own domain.",
    );
  });

  it("is a field refusal on the Domain field, so it crosses the response whole", () => {
    const error = new PublicSuffixError("github.io");
    expect(error.code).toBe(FIELD_REFUSAL_CODE);
    expect(error.message).toBe(publicSuffixRefusal("github.io"));
    expect(error.issues).toStrictEqual([
      { path: ["domain"], message: publicSuffixRefusal("github.io") },
    ]);
  });
});
