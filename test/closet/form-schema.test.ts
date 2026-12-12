import { describe, expect, it } from "vitest";

import {
  chosenGender,
  garmentFormSchema,
  pasteLinkSchema,
  TYPED_MAX,
  type GarmentFormValues,
} from "../../src/modules/closet/form-schema";

/**
 * The property the closet form's whole arrangement rests on.
 *
 * `useFormSubmit` maps `issue.path[0]` to a field name to decide which
 * input to mark and focus. The rules live in `garmentSchema`, reached
 * through a `.transform(...).pipe(...)`, so every issue is raised against
 * the *transformed* object rather than against the form state the user
 * typed into. If a path did not survive that, a message would land on the
 * wrong field or on no field at all — and it would do so silently, since
 * an unmatched name is just a mark that never appears.
 *
 * They line up because a garment is flat in both shapes. That is a fact
 * about these two schemas, not a guarantee zod makes, which is why it is
 * asserted here and not assumed in a comment.
 */
/**
The same dodge `test/lib/contracts-boundaries.test.ts` documents: a literal
`http://` in a test is autofixed to `https://` — `unicorn/prefer-https` and
`sonarjs/no-clear-text-protocols` both do it — which silently turns "this
insecure URL is rejected" into "this secure URL is rejected". Built from a
variable so no fixer can see it. Reported as guardrails#63.
*/
function httpUrl(): string {
  const scheme = "http";
  return `${scheme}://example.com`;
}

const VALID: GarmentFormValues = {
  brand: "Patagonia",
  name: "Houdini Jacket",
  category: "top",
  type: "",
  size: "M",
  color: "blue",
  colorName: "",
  colorHex: "",
  visibilityLevel: "",
  productUrl: "",
  gender: "",
  layer: "outer",
  weight: "light",
  fabric: "synthetic",
  windResistant: true,
  waterResistant: false,
};

describe("garmentFormSchema: the gender choice (design 369 §4)", () => {
  it("carries the runner's choice to the garment", () => {
    expect(garmentFormSchema.parse({ ...VALID, gender: "kids" }).gender).toBe(
      "kids",
    );
  });

  it("takes the typed name's gender word when the choice is none", () => {
    expect(
      garmentFormSchema.parse({ ...VALID, name: "Women's Houdini Jacket" })
        .gender,
    ).toBe("women");
  });

  it("keeps the runner's choice over the name's word", () => {
    expect(
      garmentFormSchema.parse({
        ...VALID,
        name: "Women's Houdini Jacket",
        gender: "unisex",
      }).gender,
    ).toBe("unisex");
  });

  it("carries no gender when nothing names one", () => {
    expect(garmentFormSchema.parse(VALID).gender).toBeUndefined();
  });
});

describe("chosenGender", () => {
  it("is the pick, else the name's word, else none", () => {
    expect(chosenGender({ gender: "men", name: "Women's Tee" })).toBe("men");
    expect(chosenGender({ gender: "", name: "Tee | Kids'" })).toBe("kids");
    expect(chosenGender({ gender: "", name: "Tee" })).toBeUndefined();
  });
});

describe("garmentFormSchema: F's TYPE (D-75, R-112)", () => {
  it("carries a picked type to the garment", () => {
    expect(garmentFormSchema.parse({ ...VALID, type: "jacket" })).toMatchObject(
      { category: "top", type: "jacket" },
    );
  });

  it("leaves an unanswered type absent, so a product may still lend one", () => {
    expect(Object.hasOwn(garmentFormSchema.parse(VALID), "type")).toBe(false);
  });

  it("refuses a type the category does not have, on the type field", () => {
    const result = garmentFormSchema.safeParse({ ...VALID, type: "shoes" });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toStrictEqual([
      ["type"],
    ]);
  });
});

describe("garmentFormSchema", () => {
  it("parses form state into a garment", () => {
    const result = garmentFormSchema.safeParse(VALID);
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      name: "Houdini Jacket",
      brand: "Patagonia",
      category: "top",
      layer: "outer",
      windResistant: true,
    });
  });

  it("leaves out a water switch the category does not declare", () => {
    // Headwear declares wind resistance but not water resistance; the form
    // state still carries an answer for it, and the garment union is strict.
    const result = garmentFormSchema.safeParse({
      ...VALID,
      category: "headwear",
      waterResistant: false,
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ windResistant: true });
    expect(Object.hasOwn(result.data ?? {}, "waterResistant")).toBe(false);
  });

  it("leaves an unstated switch absent while a read may still answer it, so the product's shows through", () => {
    const windUnstated: GarmentFormValues = {
      ...VALID,
      windResistant: undefined,
    };
    const waterUnstated: GarmentFormValues = {
      ...VALID,
      waterResistant: undefined,
    };

    const wind = garmentFormSchema.safeParse(windUnstated);
    const water = garmentFormSchema.safeParse(waterUnstated);

    expect(wind.success && water.success).toBe(true);
    expect(Object.hasOwn(wind.data ?? {}, "windResistant")).toBe(false);
    expect(wind.data).toMatchObject({ waterResistant: false });
    expect(Object.hasOwn(water.data ?? {}, "waterResistant")).toBe(false);
    expect(water.data).toMatchObject({ windResistant: true });
  });

  /**
   * Every sentence, in the schema's own words.
   *
   * The contract puts error copy in zod's `message` precisely so no
   * component authors one, which means the schema is the only place these
   * exist and the only place they can be asserted. Without an assertion
   * per sentence a mutant can empty any of them and no test notices — the
   * form would render a blank message band, which looks like a styling
   * bug rather than a missing rule.
   *
   * Each of these is reachable by typing: no input carries a `maxLength`,
   * and the name field's `required` went away with `noValidate`.
   */
  it.each([
    ["name", "", "Give it a name."],
    ["name", "x".repeat(81), "Keep the name under 80 characters."],
    ["brand", "b".repeat(61), "Keep the brand under 60 characters."],
    ["size", "s".repeat(21), "Keep the size under 20 characters."],
    ["color", "c".repeat(31), "Keep the color under 30 characters."],
    [
      "productUrl",
      "ftp://example.com",
      "Use a link that starts with https://.",
    ],
    [
      "productUrl",
      "not a url",
      "That isn't a link. Paste the address of the shop's page.",
    ],
  ])(
    "says what is wrong with %s in the contract's voice",
    (field, value, message) => {
      const result = garmentFormSchema.safeParse({ ...VALID, [field]: value });
      expect(result.success).toBe(false);
      expect(result.error?.issues).toHaveLength(1);
      expect(result.error?.issues[0]?.path).toEqual([field]);
      expect(result.error?.issues[0]?.message).toBe(message);
    },
  );

  it("keeps each field's issue on its own field when several fail at once", () => {
    // Two-plus errors is a different render path in the contract — a
    // summary block plus every field message — so the paths have to stay
    // distinct, not merely present.
    const result = garmentFormSchema.safeParse({
      ...VALID,
      brand: "b".repeat(61),
      size: "s".repeat(21),
    });
    expect(result.success).toBe(false);
    const paths = result.error?.issues.map((issue) => issue.path[0]);
    expect(paths).toHaveLength(2);
    expect(paths).toContain("brand");
    expect(paths).toContain("size");
  });

  it("drops an empty text field rather than sending an empty string", () => {
    // `garmentBase` is a strictObject over optionals: `""` is a value, and
    // absence is what "not answered" means.
    const result = garmentFormSchema.safeParse({ ...VALID, size: "  " });
    expect(result.success).toBe(true);
    // The value, not the key: an explicitly-`undefined` property still
    // satisfies `toHaveProperty`, so asserting on the key would pass for
    // `{ size: "" }` too — which is the thing being ruled out.
    expect(result.data?.size).toBeUndefined();
  });

  it("carries only the attributes the category admits", () => {
    // Shoes declare no `layer`. The union is strict, so sending one is a
    // parse error rather than a field that is quietly ignored — this is
    // what stops the form's flat state leaking into the domain shape.
    const result = garmentFormSchema.safeParse({
      ...VALID,
      category: "shoes",
      layer: "outer",
    });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty("layer");
  });
});

function parsed(overrides: Partial<GarmentFormValues>) {
  const result = garmentFormSchema.safeParse({ ...VALID, ...overrides });
  if (!result.success) throw new Error(result.error.issues[0]?.message);
  return result.data;
}

describe("§AH's colour fields, through the form schema", () => {
  it("lowercases and trims a pasted hex, so one colour has one spelling", () => {
    // The field takes a paste as readily as a sample, and brands publish
    // `#1F2A44` with whatever whitespace the clipboard brought.
    expect(
      parsed({ colorName: "navy", colorHex: "  #1F2A44  " }).colorHex,
    ).toBe("#1f2a44");
  });

  it("leaves an unanswered colour absent rather than empty", () => {
    const garment = parsed({
      colorName: "",
      colorHex: "",
      visibilityLevel: "",
    });
    expect(Object.hasOwn(garment, "colorName")).toBe(false);
    expect(Object.hasOwn(garment, "colorHex")).toBe(false);
    expect(Object.hasOwn(garment, "visibilityLevel")).toBe(false);
  });

  it("carries each answer through on its own", () => {
    // The three are independent: a name without a shade, a visibility
    // without either.
    expect(parsed({ colorName: "green" }).colorName).toBe("green");
    expect(parsed({ visibilityLevel: "hi_viz" }).visibilityLevel).toBe(
      "hi_viz",
    );
  });

  it("refuses a hex that is not one, with the schema's own sentence", () => {
    expect(() => parsed({ colorHex: "nope" })).toThrow(/six-digit hex/);
  });
});

function linkOf(productUrl: string): string | undefined {
  const parsed = garmentFormSchema.parse({ ...VALID, productUrl });
  return parsed.productUrl;
}

describe("F's product link (round 43 #93)", () => {
  it("adds https:// to a link typed without a scheme", () => {
    expect(linkOf("janji.com/afo")).toBe("https://janji.com/afo");
    expect(linkOf("  janji.com/afo ")).toBe("https://janji.com/afo");
  });

  it("keeps a link that names its scheme as typed", () => {
    expect(linkOf("https://janji.com/afo")).toBe("https://janji.com/afo");
  });

  it("leaves an empty field absent, which is how a cleared link is removed", () => {
    expect(linkOf("")).toBeUndefined();
    expect(linkOf(" ".repeat(3))).toBeUndefined();
  });

  it("takes a link typed with http and saves it on https (D-166)", () => {
    expect(linkOf(httpUrl())).toBe("https://example.com");
  });
});

/**
`text`, then spaces up to the most a field takes as typed.
*/
function typed(text: string): string {
  return text.padEnd(TYPED_MAX, " ");
}

describe("text as it is typed", () => {
  it("takes each field with the spaces around it, up to its typed limit", () => {
    expect(
      garmentFormSchema.parse({
        ...VALID,
        name: typed("Houdini Jacket"),
        brand: typed("Patagonia"),
        size: typed("M"),
        color: typed("blue"),
        colorHex: typed("#1f2a44"),
        productUrl: typed("example.com/houdini"),
      }),
    ).toMatchObject({
      name: "Houdini Jacket",
      brand: "Patagonia",
      size: "M",
      color: "blue",
      colorHex: "#1f2a44",
      productUrl: "https://example.com/houdini",
    });
  });

  it.each([
    ["name", "Keep the name under 80 characters."],
    ["brand", "Keep the brand under 60 characters."],
    ["size", "Keep the size under 20 characters."],
    ["color", "Keep the color under 30 characters."],
    ["colorHex", "Use a six-digit hex like #1f2a44."],
    ["productUrl", "That link is too long. Paste the shop page's address."],
  ])(
    "answers %s past its typed limit in the field's own words",
    (field, message) => {
      const result = garmentFormSchema.safeParse({
        ...VALID,
        [field]: `${typed("x")} `,
      });
      expect(
        result.error?.issues.map((issue) => [issue.path, issue.message]),
      ).toEqual([[[field], message]]);
    },
  );

  it("refuses a type past the typed limit, on the type field", () => {
    const result = garmentFormSchema.safeParse({
      ...VALID,
      type: `${typed("x")} `,
    });
    expect(
      result.error?.issues.map((issue) => [issue.path, issue.code]),
    ).toEqual([[["type"], "too_big"]]);
  });

  it("holds a pasted link to the same limit", () => {
    expect(
      pasteLinkSchema.parse({ productUrl: typed("example.com/houdini") }),
    ).toEqual({ productUrl: "https://example.com/houdini" });
    const result = pasteLinkSchema.safeParse({
      productUrl: `${typed("example.com/houdini")} `,
    });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "That link is too long. Paste the shop page's address.",
    ]);
  });
});
