import { describe, expect, it } from "vitest";

import { MAX_PRODUCT_LINK_LENGTH } from "../../src/lib/contracts";
import {
  linkReadInput,
  readLinkInput,
} from "../../src/modules/enrichment/inputs";

/**
 * The server functions' input contracts for a pasted link (design 318): a
 * trust boundary, so what each refuses is pinned as well as what it takes.
 */

describe("readLinkInput", () => {
  it("takes the url and nothing beside it", () => {
    expect(readLinkInput.parse({ url: "x", other: 1 })).toStrictEqual({
      url: "x",
    });
  });

  it("takes a link as long as the contract allows, and refuses one longer", () => {
    const longest = "a".repeat(MAX_PRODUCT_LINK_LENGTH);
    expect(readLinkInput.parse({ url: longest })).toStrictEqual({
      url: longest,
    });
    expect(readLinkInput.safeParse({ url: `${longest}a` }).success).toBe(false);
  });

  it.each([
    ["no url", {}],
    ["a url that is not text", { url: 7 }],
  ])("refuses %s", (_, input) => {
    expect(readLinkInput.safeParse(input).success).toBe(false);
  });
});

describe("linkReadInput", () => {
  it("takes the read's id and nothing beside it", () => {
    expect(linkReadInput.parse({ readId: "abc", other: 1 })).toStrictEqual({
      readId: "abc",
    });
  });

  it.each([
    ["no id", {}],
    ["an empty id", { readId: "" }],
    ["an id that is not text", { readId: 7 }],
  ])("refuses %s", (_, input) => {
    expect(linkReadInput.safeParse(input).success).toBe(false);
  });
});
