import { describe, expect, it } from "vitest";

import {
  agreedGender,
  genderNamedBy,
  genderOfName,
  genderOfPath,
  genderOfWord,
  PRODUCT_GENDERS,
  readGender,
} from "../../src/lib/contracts/product-genders";

describe("a product's genders (design 369 §1)", () => {
  it("are men, women, unisex and kids, in that order", () => {
    expect(PRODUCT_GENDERS).toStrictEqual(["men", "women", "unisex", "kids"]);
  });
});

describe("genderOfWord", () => {
  it.each([
    ["Men's", "men"],
    ["Mens", "men"],
    ["Men", "men"],
    ["Male", "men"],
    ["M's", "men"],
    ["Women's", "women"],
    ["Womens", "women"],
    ["Women", "women"],
    ["Female", "women"],
    ["Ladies", "women"],
    ["W's", "women"],
    ["Unisex", "unisex"],
    ["Kids'", "kids"],
    ["Kids", "kids"],
    ["Youth", "kids"],
    ["Boys'", "kids"],
    ["Girls'", "kids"],
    ["Junior", "kids"],
  ])("reads %s as %s", (word, gender) => {
    expect(genderOfWord(word)).toBe(gender);
  });

  it("reads a word in any case, with a curly apostrophe, and spaced", () => {
    expect(genderOfWord("WOMEN’S")).toBe("women");
    expect(genderOfWord("  kids’ ")).toBe("kids");
    expect(genderOfWord("Boys’")).toBe("kids");
    expect(genderOfWord("m’s")).toBe("men");
  });

  it.each(["Mensa", "Boys", "Man", "Tee", "", "Men's Tee"])(
    "reads %j as no gender",
    (word) => {
      expect(genderOfWord(word)).toBeUndefined();
    },
  );
});

describe("genderOfName", () => {
  it.each([
    ["Men's Rover Tee", "Rover Tee", "men"],
    ["Women's Day Tee", "Day Tee", "women"],
    ["Unisex Rover Tee", "Rover Tee", "unisex"],
    ["Youth Rover Tee", "Rover Tee", "kids"],
    ["Kids’ Rover Tee", "Rover Tee", "kids"],
    ["Men's | Rover Tee", "Rover Tee", "men"],
    ["Women's – Rover Tee", "Rover Tee", "women"],
    ["Rover Tee | Men's", "Rover Tee", "men"],
    ["Rover Tee - Women's", "Rover Tee", "women"],
    ["Rover Tee — Girls'", "Rover Tee", "kids"],
    ["Rover Tee – unisex", "Rover Tee", "unisex"],
    ["Rover  —  kids", "Rover", "kids"],
    ["  Men's Rover Tee  ", "Rover Tee", "men"],
  ])("reads %j as %j, %s", (name, rest, gender) => {
    expect(genderOfName(name)).toStrictEqual({ name: rest, gender });
  });

  it.each([
    "Mensa Tee",
    "Rover Tee Men's",
    "Rover Men's Tee",
    "Rover Tee|Men's",
    "x|Men's",
    "Men's",
    "Men's |",
    "Rover Tee",
  ])("leaves %j whole, with no gender", (name) => {
    expect(genderOfName(name)).toStrictEqual({
      name: name.trim(),
      gender: undefined,
    });
  });

  it("reads a long run of spaces once, not again from each", () => {
    const name = `a${" ".repeat(100_000)}b`;
    const started = performance.now();
    expect(genderOfName(name).gender).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("trims a name with no gender", () => {
    expect(genderOfName("  Rover Tee ")).toStrictEqual({
      name: "Rover Tee",
      gender: undefined,
    });
  });
});

describe("genderNamedBy", () => {
  it("reads a whole word, then a name's leading or trailing word", () => {
    expect(genderNamedBy("Mens")).toBe("men");
    expect(genderNamedBy("Women's Tops")).toBe("women");
    expect(genderNamedBy("Tops - Unisex")).toBe("unisex");
    expect(genderNamedBy("Tops")).toBeUndefined();
  });
});

describe("agreedGender", () => {
  it("is the one gender every source that says one says", () => {
    expect(agreedGender(["men", undefined, "men"])).toBe("men");
    expect(agreedGender([undefined, "kids"])).toBe("kids");
  });

  it("is none when nothing says one, or two say different ones", () => {
    expect(agreedGender([undefined, undefined])).toBeUndefined();
    expect(agreedGender([])).toBeUndefined();
    expect(agreedGender(["men", "women"])).toBeUndefined();
    expect(agreedGender(["unisex", "men"])).toBeUndefined();
  });
});

describe("genderOfPath", () => {
  it.each([
    ["https://shop.example.com/mens/rover-tee", "men"],
    ["https://shop.example.com/collections/men/products/x", "men"],
    ["https://shop.example.com/WOMENS/rover-tee", "women"],
    ["https://shop.example.com/women/rover-tee", "women"],
    ["https://shop.example.com/unisex/rover-tee", "unisex"],
    ["https://shop.example.com/kids/rover-tee", "kids"],
    ["https://shop.example.com/Youth/rover-tee", "kids"],
  ])("reads %s as %s", (url, gender) => {
    expect(genderOfPath(url)).toBe(gender);
  });

  it.each([
    "https://shop.example.com/mens-rover-tee",
    "https://shop.example.com/p/rover?gender=mens",
    "https://shop.example.com/p/rover#womens",
    "https://mens.example.com/p/rover",
    "https://shop.example.com/men/women/rover",
    "not an address",
    "https://shop.example.com/constructor/rover",
    undefined,
  ])("reads %j as no gender", (url) => {
    expect(genderOfPath(url)).toBeUndefined();
  });
});

describe("readGender (owner's call 1)", () => {
  const PAGE = "https://shop.example.com/p/rover";

  it("takes the one source that says a gender", () => {
    expect(
      readGender({ name: "Women's Rover", data: undefined, landed: PAGE }),
    ).toBe("women");
    expect(readGender({ name: "Rover", data: "kids", landed: PAGE })).toBe(
      "kids",
    );
    expect(
      readGender({
        name: "Rover",
        data: undefined,
        landed: "https://shop.example.com/womens/rover",
      }),
    ).toBe("women");
  });

  it("takes a gender every source agrees on", () => {
    expect(
      readGender({
        name: "Men's Rover",
        data: "men",
        landed: "https://shop.example.com/mens/rover",
      }),
    ).toBe("men");
  });

  it("gives none when two sources disagree", () => {
    expect(
      readGender({ name: "Men's Rover", data: "women", landed: PAGE }),
    ).toBeUndefined();
    expect(
      readGender({
        name: undefined,
        data: "men",
        landed: "https://shop.example.com/womens/rover",
      }),
    ).toBeUndefined();
  });

  it("gives none when no source says one", () => {
    expect(
      readGender({ name: undefined, data: undefined, landed: undefined }),
    ).toBeUndefined();
  });
});
