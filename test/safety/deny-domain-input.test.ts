import { describe, expect, it } from "vitest";

import {
  denyDomainServerInput,
  isPublicSuffix,
  publicSuffixRefusal,
} from "../../src/modules/safety/deny-domain-input";

const why = "counterfeit shop";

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

describe("denying a domain, on the server (#1312)", () => {
  it.each([
    ["co.uk", "co.uk"],
    ["github.io", "github.io"],
    ["www.co.uk", "co.uk"],
    ["https://www.co.uk/item", "co.uk"],
  ])("refuses %s on the Domain field, naming %s", (domain, site) => {
    const result = denyDomainServerInput.safeParse({ domain, reason: why });
    expect(result.error?.issues).toStrictEqual([
      expect.objectContaining({
        path: ["domain"],
        message: `${site} is an ending many sites share. Enter the site's own domain.`,
      }),
    ]);
  });

  it("says the owner's sentence", () => {
    expect(publicSuffixRefusal("co.uk")).toBe(
      "co.uk is an ending many sites share. Enter the site's own domain.",
    );
  });

  it.each(["example.co.uk", "https://shop.github.io/item", "spam.example"])(
    "accepts %s, as typed",
    (domain) => {
      expect(
        denyDomainServerInput.parse({ domain, reason: why }),
      ).toStrictEqual({ domain, reason: why });
    },
  );

  it("says only the form's own refusal for what names no site", () => {
    const result = denyDomainServerInput.safeParse({
      domain: "example",
      reason: why,
    });
    expect(result.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "That isn't a domain or an https link.",
    ]);
  });
});
