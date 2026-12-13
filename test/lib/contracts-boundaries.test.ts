import { describe, expect, it } from "vitest";
import type { z } from "zod";

import {
  brandNameSchema,
  COMPOSITION_LIMITS,
  MAX_HOST_LABELS,
  MAX_HOST_LENGTH,
  validExtracted,
  MAX_PRODUCT_CODES,
  effortSchema,
  entryTagSchema,
  fabricSchema,
  GARMENT_BRAND_MAX,
  GARMENT_NAME_MAX,
  garmentSchema,
  httpsUrlProblem,
  httpsUrlSchema,
  MAX_PRODUCT_LINK_LENGTH,
  PRODUCT_LINK_TOO_LONG,
  productLinkProblem,
  productLinkSchema,
  itemFlagSchema,
  TRACKING_PARAMETERS,
  latitudeSchema,
  layerSchema,
  longitudeSchema,
  performanceBucketSchema,
  productNameSchema,
  shownNameSchema,
  thermalLevelSchema,
  verdictSchema,
  weightSchema,
} from "../../src/lib/contracts";

/**
 * `lib/contracts` is the trust boundary — every server function parses
 * through it and nothing writes a garment, run or entry without it. Its
 * numbers and its enum members *are* the contract.
 *
 * None of them were pinned. Mutation testing put a number on it: 53%, with
 * every `min`/`max` mutable and every enum member replaceable with `""`
 * while the whole suite stayed green, because the tests that touch these
 * schemas all pass well-formed values comfortably inside every bound.
 *
 * These assert at the boundary, not near it. `expect(parse("x")).toBe ok`
 * cannot tell `.max(80)` from `.max(1)`.
 */

/**
Accepts every listed member and nothing else.
*/
function expectEnum(
  schema: z.ZodType<string>,
  members: readonly string[],
): void {
  for (const member of members) {
    expect(schema.safeParse(member).success, `${member} should parse`).toBe(
      true,
    );
  }
  for (const outsider of ["", "nope", members.join("")]) {
    expect(
      schema.safeParse(outsider).success,
      `${outsider} should not parse`,
    ).toBe(false);
  }
}

/**
Accepts a string of exactly `max` characters and rejects one longer, or an
empty one.
*/
function expectLength(schema: z.ZodType<string>, max: number): void {
  expect(schema.safeParse("a".repeat(max)).success).toBe(true);
  expect(schema.safeParse("a".repeat(max + 1)).success).toBe(false);
  expect(schema.safeParse("").success).toBe(false);
}

/**
Accepts both ends of the range and rejects just outside each.
*/
function expectRange(
  schema: z.ZodType<number>,
  { min, max }: { min: number; max: number },
): void {
  expect(schema.safeParse(min).success, `${String(min)} is in range`).toBe(
    true,
  );
  expect(schema.safeParse(max).success, `${String(max)} is in range`).toBe(
    true,
  );
  expect(schema.safeParse(min - 1).success).toBe(false);
  expect(schema.safeParse(max + 1).success).toBe(false);
}

describe("enums admit exactly their members", () => {
  it("layer", () => {
    expectEnum(layerSchema, ["base", "mid", "outer"]);
  });
  it("weight", () => {
    expectEnum(weightSchema, ["light", "mid", "heavy"]);
  });
  it("fabric", () => {
    expectEnum(fabricSchema, [
      "synthetic",
      "merino",
      "cotton",
      "blend",
      "down",
    ]);
  });
  it("effort", () => {
    expectEnum(effortSchema, ["easy", "steady", "workout", "race"]);
  });
  it("item flag", () => {
    expectEnum(itemFlagSchema, ["too_much", "not_enough"]);
  });
  it("entry tag", () => {
    // The tag list is a product vocabulary; a member vanishing silently
    // would drop a filter the feed offers.
    expect(entryTagSchema.safeParse("cold_first_mile").success).toBe(true);
    expect(entryTagSchema.safeParse("hands_sweaty").success).toBe(true);
    expect(entryTagSchema.safeParse("").success).toBe(false);
    expect(entryTagSchema.safeParse("rain").success).toBe(false);
  });
  it("performance bucket", () => {
    expect(performanceBucketSchema.safeParse("").success).toBe(false);
    expect(performanceBucketSchema.safeParse("nope").success).toBe(false);
  });
});

/**
Does a garment parse with `field` set to a string of `length`?
*/
function isAcceptedAt(field: string, length: number): boolean {
  return garmentSchema.safeParse({
    category: "top",
    name: field === "name" ? "a".repeat(length) : "Shirt",
    ...(field !== "name" && { [field]: "a".repeat(length) }),
  }).success;
}

describe("string fields hold their declared length", () => {
  it("brand name is 1..60", () => {
    expectLength(brandNameSchema, 60);
  });
  it("product name is 1..120", () => {
    expectLength(productNameSchema, 120);
  });
  it("garment name is 1..80, and the other identity fields are shorter", () => {
    expect(isAcceptedAt("name", 80)).toBe(true);
    expect(isAcceptedAt("name", 81)).toBe(false);
    expect(isAcceptedAt("name", 0)).toBe(false);
    expect(isAcceptedAt("brand", 60)).toBe(true);
    expect(isAcceptedAt("brand", 61)).toBe(false);
    expect(isAcceptedAt("size", 20)).toBe(true);
    expect(isAcceptedAt("size", 21)).toBe(false);
    expect(isAcceptedAt("color", 30)).toBe(true);
    expect(isAcceptedAt("color", 31)).toBe(false);
  });
});

describe("numeric ranges hold both ends", () => {
  it("verdict is -2..2 and whole", () => {
    expectRange(verdictSchema, { min: -2, max: 2 });
    expect(verdictSchema.safeParse(1.5).success).toBe(false);
  });
  it("thermal level is -2..2 and whole", () => {
    expectRange(thermalLevelSchema, { min: -2, max: 2 });
    expect(thermalLevelSchema.safeParse(0.5).success).toBe(false);
  });
  it("latitude is -90..90", () => {
    expectRange(latitudeSchema(), { min: -90, max: 90 });
  });
  it("longitude is -180..180", () => {
    expectRange(longitudeSchema(), { min: -180, max: 180 });
  });
});

/**
 * Built from a scheme rather than written out, and not for style.
 *
 * `sonarjs/no-clear-text-protocols` **autofixes** a literal `http://` to
 * `https://`, and its fixer runs in the format chain — so the assertion
 * "this insecure URL is rejected" was silently rewritten into "this secure
 * URL is rejected", which then failed for the opposite of the stated
 * reason. A rule that edits a test to make it wrong is worth a comment.
 */
function urlWithScheme(scheme: string): string {
  return `${scheme}://janji.com`;
}

describe("httpsUrlSchema", () => {
  it("takes https and refuses every other scheme", () => {
    expect(httpsUrlSchema.safeParse("https://janji.com/rover").success).toBe(
      true,
    );
    expect(httpsUrlSchema.safeParse(urlWithScheme("http")).success).toBe(false);
    expect(httpsUrlSchema.safeParse(urlWithScheme("ftp")).success).toBe(false);
    // `javascript:` is why this is a scheme allowlist rather than a
    // "starts with http" check — the value reaches an href.
    expect(httpsUrlSchema.safeParse("javascript:alert(1)").success).toBe(false);
  });

  it("refuses a string that is not a URL at all", () => {
    expect(httpsUrlSchema.safeParse("not a url").success).toBe(false);
    expect(httpsUrlSchema.safeParse("").success).toBe(false);
  });

  it("refuses a host with no dot, which is no shop's page", () => {
    expect(httpsUrlSchema.safeParse("https://janji").success).toBe(false);
    expect(httpsUrlSchema.safeParse("https://j.co").success).toBe(true);
  });

  it("says which of round 43's two things was wrong, once", () => {
    const notALink = "That isn't a link. Paste the address of the shop's page.";
    for (const value of ["not a url", "https://janji", "javascript:alert(1)"]) {
      expect(httpsUrlSchema.safeParse(value).error?.issues).toEqual([
        expect.objectContaining({ message: notALink }),
      ]);
    }
    for (const scheme of ["http", "ftp"]) {
      expect(
        httpsUrlSchema.safeParse(urlWithScheme(scheme)).error?.issues,
      ).toEqual([
        expect.objectContaining({
          message: "Use a link that starts with https://.",
        }),
      ]);
    }
  });
});

describe("httpsUrlProblem", () => {
  it("has nothing to say of a good link", () => {
    expect(httpsUrlProblem("https://janji.com/rover")).toBeUndefined();
  });

  it("names round 43's sentence for each thing wrong", () => {
    const notALink = "That isn't a link. Paste the address of the shop's page.";
    expect(httpsUrlProblem("not a url")).toBe(notALink);
    expect(httpsUrlProblem("https://janji")).toBe(notALink);
    expect(httpsUrlProblem("javascript:alert(1)")).toBe(notALink);
    expect(httpsUrlProblem(urlWithScheme("http"))).toBe(
      "Use a link that starts with https://.",
    );
  });
});

describe("a product link is somebody else's page (SA-L14)", () => {
  it.each([
    "https://dialed.run/desk/review-photo/snapshots/x",
    "https://dialed.run/account/sign-in?deleting=1",
    "https://www.dialed.run/onboarding/done",
    "https://app.dialed.run/feed",
    "https://photos.dialed.run/0123456789abcdef0123456789abcdef",
    "https://DIALED.RUN/x",
    "https://dialed.run./onboarding/done",
  ])("refuses the app's own host: %s", (link) => {
    expect(productLinkProblem(link)).toBe(
      "That's a dialed.run page. Paste the address of the shop's page.",
    );
    expect(productLinkSchema.safeParse(link).success).toBe(false);
  });

  it.each(["https://notdialed.run/x", "https://dialed.running.com/x"])(
    "still takes a shop whose name only looks like it: %s",
    (link) => {
      expect(productLinkProblem(link)).toBeUndefined();
    },
  );
});

describe("productLinkSchema (D-166)", () => {
  it("takes https exactly as typed: no `URL` normalisation, no trailing slash", () => {
    expect(productLinkSchema.parse("https://janji.com/rover")).toBe(
      "https://janji.com/rover",
    );
    expect(productLinkSchema.parse("https://janji.com")).toBe(
      "https://janji.com",
    );
  });

  it("takes an explicit http:// and gives it back on https", () => {
    // Owner, 2026-11-06: "only a non-URL errors". The output is still
    // https only, so nothing downstream ever sees http.
    expect(productLinkSchema.parse(`${urlWithScheme("http")}/rover?c=1`)).toBe(
      "https://janji.com/rover?c=1",
    );
    // Either case of the scheme, and only the scheme moves.
    expect(productLinkSchema.parse(`${urlWithScheme("HTTP")}/Rover`)).toBe(
      "https://janji.com/Rover",
    );
    // A path that merely contains "http:" is not rewritten.
    expect(productLinkSchema.parse("https://janji.com/http:x")).toBe(
      "https://janji.com/http:x",
    );
  });

  it.each([
    "https:nike.com/../../onboarding/done",
    "https:/nike.com/../onboarding/done",
    "http:nike.com/x",
    "HTTPS:/nike.com/x",
    "https:///nike.com/x",
    " https://nike.com/x",
    "https:nike.com/go/https://x.example",
  ])("refuses %s, which is not a scheme and then exactly //", (value) => {
    expect(productLinkSchema.safeParse(value).error?.issues).toEqual([
      expect.objectContaining({
        message: "Use a link that starts with https://.",
      }),
    ]);
  });

  it("takes either case of the scheme before its //", () => {
    expect(productLinkSchema.parse("HTTPS://janji.com/x")).toBe(
      "HTTPS://janji.com/x",
    );
  });

  it("still refuses a non-link and a scheme that is not the web's", () => {
    const notALink = "That isn't a link. Paste the address of the shop's page.";
    for (const value of ["not a url", "https://janji", "javascript:alert(1)"]) {
      expect(productLinkSchema.safeParse(value).error?.issues).toEqual([
        expect.objectContaining({ message: notALink }),
      ]);
    }
    for (const scheme of ["ftp", "ws"]) {
      expect(
        productLinkSchema.safeParse(urlWithScheme(scheme)).error?.issues,
      ).toEqual([
        expect.objectContaining({
          message: "Use a link that starts with https://.",
        }),
      ]);
    }
  });
});

/**
A product link with this query, parsed.
*/
function link(query: string): string {
  return productLinkSchema.parse(`https://shop.example/p/rover${query}`);
}

describe("productLinkSchema: the known tracking parameters removed on save", () => {
  it("removes each class of tracking parameter, in any case", () => {
    expect(link("?utm_source=mail&UTM_Campaign=fall")).toBe(
      "https://shop.example/p/rover",
    );
    expect(link("?gclid=a&FBCLID=b&msclkid=c")).toBe(
      "https://shop.example/p/rover",
    );
    expect(link("?mc_eid=a&_hsenc=b&_kx=c")).toBe(
      "https://shop.example/p/rover",
    );
    expect(link("?irclickid=a&cjevent=b&ranMID=c")).toBe(
      "https://shop.example/p/rover",
    );
  });

  it("keeps ref, tag and every other parameter, as typed and in order", () => {
    expect(link("?ref=Run&utm_medium=x&tag=a%20b&variant=123")).toBe(
      "https://shop.example/p/rover?ref=Run&tag=a%20b&variant=123",
    );
    expect(link("?gclid=1&Color=Navy")).toBe(
      "https://shop.example/p/rover?Color=Navy",
    );
    expect(link("?size=M&fbclid=1")).toBe(
      "https://shop.example/p/rover?size=M",
    );
  });

  it("reads a parameter's name up to its `=`, or the whole piece when it has none", () => {
    expect(link("?gclid&size=M")).toBe("https://shop.example/p/rover?size=M");
    expect(link("?sku")).toBe("https://shop.example/p/rover?sku");
    expect(link("?gclidx=1")).toBe("https://shop.example/p/rover?gclidx=1");
  });

  it("keeps the fragment, and a link with no query, exactly as typed", () => {
    expect(link("?utm_source=a&size=M#reviews")).toBe(
      "https://shop.example/p/rover?size=M#reviews",
    );
    expect(link("?utm_source=a#reviews")).toBe(
      "https://shop.example/p/rover#reviews",
    );
    expect(link("#utm_source=a")).toBe(
      "https://shop.example/p/rover#utm_source=a",
    );
    expect(link("?")).toBe("https://shop.example/p/rover?");
  });

  it("removes them from an http link it moves to https", () => {
    expect(productLinkSchema.parse("http://shop.example/p?utm_id=1")).toBe(
      "https://shop.example/p",
    );
  });

  it("is this table", () => {
    expect(TRACKING_PARAMETERS.prefix).toBe("utm_");
    expect([...TRACKING_PARAMETERS.names]).toStrictEqual([
      "gclid",
      "gclsrc",
      "gbraid",
      "wbraid",
      "dclid",
      "gad_source",
      "srsltid",
      "fbclid",
      "msclkid",
      "ttclid",
      "twclid",
      "li_fat_id",
      "yclid",
      "ysclid",
      "igshid",
      "epik",
      "rdt_cid",
      "_gl",
      "_ga",
      "mc_cid",
      "mc_eid",
      "_hsenc",
      "_hsmi",
      "mkt_tok",
      "_kx",
      "ck_subscriber_id",
      "ml_subscriber",
      "ml_subscriber_hash",
      "oly_enc_id",
      "oly_anon_id",
      "vero_id",
      "vero_conv",
      "_bta_tid",
      "_bta_c",
      "irclickid",
      "irgwc",
      "cjevent",
      "cjdata",
      "awc",
      "sscid",
      "ranmid",
      "raneaid",
      "ransiteid",
      "ranlinkid",
      "clickref",
    ]);
  });
});

describe("productLinkProblem (D-166)", () => {
  it("has nothing to say of an https or an explicit http link", () => {
    expect(productLinkProblem("https://janji.com/rover")).toBeUndefined();
    expect(productLinkProblem(urlWithScheme("http"))).toBeUndefined();
  });

  it("names round 43's sentence for each thing still wrong", () => {
    expect(productLinkProblem("not a url")).toBe(
      "That isn't a link. Paste the address of the shop's page.",
    );
    expect(productLinkProblem(urlWithScheme("ftp"))).toBe(
      "Use a link that starts with https://.",
    );
  });
});

describe("the garment union is closed", () => {
  it("rejects a category outside the enum", () => {
    expect(
      garmentSchema.safeParse({ category: "hat", name: "Cap" }).success,
    ).toBe(false);
  });

  it("rejects an attribute the category does not admit", () => {
    // strictObject: shoes take no `layer`, and a form sending one is a bug
    // rather than something to quietly drop.
    expect(
      garmentSchema.safeParse({ category: "shoes", name: "Pegasus" }).success,
    ).toBe(true);
    expect(
      garmentSchema.safeParse({
        category: "shoes",
        name: "Pegasus",
        layer: "base",
      }).success,
    ).toBe(false);
  });
});

describe("validExtracted keeps each field that passes its own schema (SA-L17)", () => {
  it("drops a bad field and keeps the good ones beside it", () => {
    expect(
      validExtracted({
        name: "Rover Tee",
        imageUrl: "//cdn.example.com/x.jpg",
        windResistant: false,
        weight: "heavyish",
      }),
    ).toStrictEqual({ name: "Rover Tee", windResistant: false });
  });

  it("bounds a name and a brand as a product's, and a hint as a brand's", () => {
    const fields = {
      name: "n".repeat(120),
      brand: "b".repeat(60),
      categoryHint: "c".repeat(60),
    };
    expect(validExtracted(fields)).toStrictEqual(fields);
    expect(
      validExtracted({
        name: "n".repeat(121),
        brand: "b".repeat(61),
        categoryHint: "c".repeat(61),
      }),
    ).toStrictEqual({});
    expect(validExtracted({ brand: "", name: "" })).toStrictEqual({});
  });

  it("keeps a page's codes up to the cap, and its stock word (design 364 §4)", () => {
    const codes = Array.from({ length: MAX_PRODUCT_CODES }, (_, index) => ({
      kind: "gtin" as const,
      code: String(index),
    }));
    expect(
      validExtracted({ codes, availability: "out_of_stock" }),
    ).toStrictEqual({ codes, availability: "out_of_stock" });
    expect(MAX_PRODUCT_CODES).toBe(100);
    expect(
      validExtracted({
        codes: [...codes, { kind: "gtin", code: "x" }],
        availability: "gone",
      }),
    ).toStrictEqual({});
    expect(
      validExtracted({
        codes: [{ kind: "isbn", code: "1" }],
      }),
    ).toStrictEqual({});
    expect(
      validExtracted({ codes: [{ kind: "sku", code: "" }] }),
    ).toStrictEqual({});
    expect(
      validExtracted({ codes: [{ kind: "sku", code: "x".repeat(65) }] }),
    ).toStrictEqual({});
    const longest = [{ kind: "mpn" as const, code: "x".repeat(64) }];
    expect(validExtracted({ codes: longest })).toStrictEqual({
      codes: longest,
    });
  });

  it("keeps nothing it has no schema for, and nothing undefined", () => {
    expect(
      validExtracted({
        name: undefined,
        imageUrl: "https://shop.example/x.jpg",
      }),
    ).toStrictEqual({ imageUrl: "https://shop.example/x.jpg" });
    expect(Object.keys(validExtracted({ name: undefined }))).toStrictEqual([]);
  });

  it("keeps a field as its schema parsed it, without keys the schema does not name", () => {
    expect(
      validExtracted({
        fabricComposition: {
          verbatim: "100% merino",
          note: "x",
          parts: [{ materials: [{ material: "merino", pct: 100, note: "y" }] }],
        },
      }),
    ).toStrictEqual({
      fabricComposition: {
        verbatim: "100% merino",
        parts: [{ materials: [{ material: "merino", pct: 100 }] }],
      },
    });
  });
});

/**
A product link exactly `length` characters long.
*/
function linkOfLength(length: number): string {
  return "https://shop.example/".padEnd(length, "x");
}

describe("a product link's length (SA-M17)", () => {
  it("keeps a link as long as the ceiling, and refuses one past it with the sentence", () => {
    expect(MAX_PRODUCT_LINK_LENGTH).toBe(2048);
    expect(
      productLinkProblem(linkOfLength(MAX_PRODUCT_LINK_LENGTH)),
    ).toBeUndefined();
    expect(productLinkProblem(linkOfLength(MAX_PRODUCT_LINK_LENGTH + 1))).toBe(
      PRODUCT_LINK_TOO_LONG,
    );
    expect(
      productLinkSchema.safeParse(linkOfLength(MAX_PRODUCT_LINK_LENGTH + 1)),
    ).toMatchObject({
      success: false,
    });
    expect(PRODUCT_LINK_TOO_LONG).toBe(
      "That link is too long. Paste the shop page's address.",
    );
  });
});

const NOT_A_LINK = "That isn't a link. Paste the address of the shop's page.";

/**
A host of `count` labels: one-letter ones, then `com`.
*/
function hostOfLabels(count: number): string {
  return "a.".repeat(count - 1) + "com";
}

/**
A host exactly `length` characters long.
*/
function hostOfLength(length: number): string {
  return "shop.".padEnd(length - 4, "a") + ".com";
}

/**
An image address exactly `length` characters long.
*/
function imageOfLength(length: number): string {
  return "https://cdn.example.com/".padEnd(length, "a");
}

describe("a link's host is no longer than a name can be", () => {
  it("keeps a host of MAX_HOST_LABELS labels and refuses one more", () => {
    expect(MAX_HOST_LABELS).toBe(10);
    expect(
      productLinkProblem(`https://${hostOfLabels(MAX_HOST_LABELS)}/p`),
    ).toBeUndefined();
    expect(
      productLinkProblem(`https://${hostOfLabels(MAX_HOST_LABELS + 1)}/p`),
    ).toBe(NOT_A_LINK);
    expect(productLinkProblem(`https://${hostOfLabels(102)}/p`)).toBe(
      NOT_A_LINK,
    );
  });

  it("keeps a host of MAX_HOST_LENGTH characters and refuses one more", () => {
    expect(MAX_HOST_LENGTH).toBe(253);
    expect(
      productLinkProblem(`https://${hostOfLength(MAX_HOST_LENGTH)}/p`),
    ).toBeUndefined();
    expect(
      productLinkProblem(`https://${hostOfLength(MAX_HOST_LENGTH + 1)}/p`),
    ).toBe(NOT_A_LINK);
    expect(
      httpsUrlProblem(`https://${hostOfLength(MAX_HOST_LENGTH + 1)}/p`),
    ).toBe(NOT_A_LINK);
  });
});

/**
A composition at the edge of every limit, or one past it where `over` says.
*/
function compositionAt(over: keyof typeof COMPOSITION_LIMITS | undefined) {
  const length = (key: keyof typeof COMPOSITION_LIMITS) =>
    COMPOSITION_LIMITS[key] + (over === key ? 1 : 0);
  const material = { material: "m".repeat(length("name")), pct: 10 };
  const part = {
    part: "p".repeat(length("name")),
    materials: Array.from({ length: length("materials") }, () => material),
  };
  return {
    verbatim: "v".repeat(length("verbatim")),
    parts: Array.from({ length: length("parts") }, () => part),
  };
}

describe("what a stored composition and image may hold", () => {
  it("are the owner's numbers", () => {
    expect(COMPOSITION_LIMITS).toStrictEqual({
      verbatim: 500,
      parts: 10,
      materials: 10,
      name: 60,
    });
  });

  it("keeps a composition at every limit", () => {
    const fabricComposition = compositionAt(undefined);
    expect(validExtracted({ fabricComposition })).toStrictEqual({
      fabricComposition,
    });
  });

  it.each(["verbatim", "parts", "materials", "name"] as const)(
    "drops a composition one past its %s limit, and keeps the rest",
    (over) => {
      expect(
        validExtracted({ name: "Tee", fabricComposition: compositionAt(over) }),
      ).toStrictEqual({ name: "Tee" });
    },
  );

  it.each([
    ["a material", { material: "m".repeat(61), pct: 10 }, "p".repeat(60)],
    ["a part", { material: "m".repeat(60), pct: 10 }, "p".repeat(61)],
  ])(
    "drops a composition whose %s name alone is one past the limit",
    (_, material, part) => {
      const fabricComposition = {
        verbatim: "x",
        parts: [{ part, materials: [material] }],
      };
      expect(validExtracted({ name: "Tee", fabricComposition })).toStrictEqual({
        name: "Tee",
      });
    },
  );

  it("keeps a composition with a short part name", () => {
    const fabricComposition = {
      verbatim: "x",
      parts: [{ part: "Body", materials: [{ material: "Cotton", pct: 100 }] }],
    };
    expect(validExtracted({ fabricComposition })).toStrictEqual({
      fabricComposition,
    });
  });

  it("drops a composition part with no materials", () => {
    const fabricComposition = { verbatim: "x", parts: [{ materials: [] }] };
    expect(validExtracted({ fabricComposition })).toStrictEqual({});
  });

  it("keeps an image address as long as a product link and drops a longer one", () => {
    expect(
      validExtracted({ imageUrl: imageOfLength(MAX_PRODUCT_LINK_LENGTH) }),
    ).toStrictEqual({ imageUrl: imageOfLength(MAX_PRODUCT_LINK_LENGTH) });
    expect(
      validExtracted({
        name: "Tee",
        imageUrl: imageOfLength(MAX_PRODUCT_LINK_LENGTH + 1),
      }),
    ).toStrictEqual({ name: "Tee" });
    expect(
      validExtracted({
        imageUrl: ["http:", "//cdn.example.com/a.jpg"].join(""),
      }),
    ).toStrictEqual({});
  });
});

describe("the name a page showed a piece with (#1407)", () => {
  it("holds a stored brand and name as they are, or no brand", () => {
    const stored = { brand: " Plain ", name: " As stored " };
    expect(shownNameSchema().parse(stored)).toStrictEqual(stored);
    const unbranded = shownNameSchema().parse(
      JSON.parse('{"brand":null,"name":"Beanie"}'),
    );
    expect(unbranded.brand).toBeNull();
  });

  it("takes no more than a stored row can hold", () => {
    const longest = {
      brand: "b".repeat(GARMENT_BRAND_MAX),
      name: "n".repeat(GARMENT_NAME_MAX),
    };
    expect(shownNameSchema().safeParse(longest).success).toBe(true);
    expect(
      shownNameSchema().safeParse({ ...longest, brand: `${longest.brand}b` })
        .success,
    ).toBe(false);
    expect(
      shownNameSchema().safeParse({ ...longest, name: `${longest.name}n` })
        .success,
    ).toBe(false);
  });

  it("needs the name, and says whether a brand was shown", () => {
    expect(shownNameSchema().safeParse({ brand: "Plain" }).success).toBe(false);
    expect(shownNameSchema().safeParse({ name: "Beanie" }).success).toBe(false);
  });
});
