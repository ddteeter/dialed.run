import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  apiBands,
  bandIdAt,
  bandIdSchema,
  bandsSchemas,
} from "../../src/lib/contracts/api-v1/bands";
import { bandFloorC, bandLabel } from "../../src/lib/contracts/temperature";

/**
 * The feels-like bands the read API names (design 346 §Endpoints): the
 * list `/v1/bands` answers and the id a run's band carries, both read
 * from `bandFloorC` and `bandLabel`.
 */
const NULL = z.null().parse(JSON.parse("null"));

const BAND = {
  id: "0-5c",
  floorC: 0,
  ceilingC: 5,
  labelC: "0–5°",
  labelF: "32–41°",
  guidePublished: false,
  guideUrl: NULL,
} as const;

describe("the band list", () => {
  it("runs from −60 °C to 60 °C, coldest first, each band ending where the next starts", () => {
    const bands = apiBands();
    expect(bands).toHaveLength(24);
    expect(bands[0]).toStrictEqual({
      id: "-60--55c",
      floorC: -60,
      ceilingC: -55,
      labelC: "−60–−55°",
      labelF: "−76–−67°",
      guidePublished: false,
      guideUrl: NULL,
    });
    expect(bands.at(-1)).toMatchObject({
      id: "55-60c",
      floorC: 55,
      ceilingC: 60,
    });
    expect(bands.slice(1).map(({ floorC }) => floorC)).toStrictEqual(
      bands.slice(0, -1).map(({ ceilingC }) => ceilingC),
    );
  });

  it("holds the band at freezing and the one below it, by their ids", () => {
    const ids = apiBands().map(({ id }) => id);
    expect(ids).toContain("0-5c");
    expect(ids).toContain("-5-0c");
    expect(apiBands().find(({ id }) => id === "0-5c")).toStrictEqual(BAND);
  });

  it("is the app's own bands: each floor is bandFloorC's, each label bandLabel's", () => {
    for (const band of apiBands()) {
      expect(bandFloorC(band.floorC)).toBe(band.floorC);
      expect(bandFloorC(band.ceilingC - 0.01)).toBe(band.floorC);
      expect(band.labelC).toBe(bandLabel(band.floorC, "c"));
      expect(band.labelF).toBe(bandLabel(band.floorC, "f"));
      expect(band.guidePublished).toBe(false);
      expect(band.guideUrl).toBeNull();
    }
  });

  it("gives every band an id of its own that the id's schema takes", () => {
    const ids = apiBands().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(bandIdSchema().parse(id)).toBe(id);
    }
  });
});

describe("the band a feels-like falls in", () => {
  it.each([
    [0, "0-5c"],
    [4.99, "0-5c"],
    [5, "5-10c"],
    [-0.1, "-5-0c"],
    [-17.5, "-20--15c"],
    [-60, "-60--55c"],
    [59.99, "55-60c"],
  ])("%s °C is in %s", (feelsLikeC, id) => {
    expect(bandIdAt(feelsLikeC)).toBe(id);
  });

  it.each([-60.01, 60, 1000, NaN])(
    "%s °C is in none: the list does not hold it",
    (feelsLikeC) => {
      expect(bandIdAt(feelsLikeC)).toBeUndefined();
    },
  );
});

describe("a band's id", () => {
  it.each(["0-5", "0-5cc", "x0-5c", "100-105c", "0--c", "", "0-5C"])(
    "refuses %j",
    (id) => {
      expect(bandIdSchema().safeParse(id).success).toBe(false);
    },
  );
});

describe("/v1/bands' answer", () => {
  it.each(["everything", "shared_and_public"] as const)(
    "under %s is the list and its scope, and nothing else",
    (scope) => {
      const answer = { data: apiBands(), scope };
      const schema = bandsSchemas()[scope];
      expect(schema.parse(answer)).toStrictEqual(answer);
      expect(schema.safeParse({ ...answer, next: "x" }).success).toBe(false);
      expect(schema.safeParse({ ...answer, scope: "other" }).success).toBe(
        false,
      );
    },
  );

  it("names its own scope and not the other", () => {
    const answer = { data: [], scope: "everything" };
    expect(bandsSchemas().shared_and_public.safeParse(answer).success).toBe(
      false,
    );
  });

  it("has these members on a band and no other", () => {
    const one = { data: [BAND], scope: "everything" };
    expect(bandsSchemas().everything.parse(one)).toStrictEqual(one);
    expect(
      bandsSchemas().everything.safeParse({
        data: [{ ...BAND, tempC: 2 }],
        scope: "everything",
      }).success,
    ).toBe(false);
    expect(Object.keys(BAND)).toStrictEqual([
      "id",
      "floorC",
      "ceilingC",
      "labelC",
      "labelF",
      "guidePublished",
      "guideUrl",
    ]);
  });

  it.each([
    ["a floor below the list", { floorC: -61 }],
    ["a floor past the list", { floorC: 61 }],
    ["a floor that is no whole degree", { floorC: 0.5 }],
    ["a ceiling below the list", { ceilingC: -61 }],
    ["a ceiling past the list", { ceilingC: 61 }],
    ["a ceiling that is no whole degree", { ceilingC: 5.5 }],
    ["a Celsius label past its length", { labelC: "−60–−55°C" }],
    ["a Fahrenheit label past its length", { labelF: "−76–−67°F" }],
    ["an id that is none", { id: "freezing" }],
    ["an id past its length", { id: "-60--55cc" }],
    ["a guide address that is no URL", { guideUrl: "guides/0-5c" }],
    [
      "a guide address past its length",
      { guideUrl: `https://dialed.run/${"g".repeat(200)}` },
    ],
    ["no word on its guide", { guidePublished: "no" }],
  ])("refuses a band with %s", (_, change) => {
    expect(
      bandsSchemas().everything.safeParse({
        data: [{ ...BAND, ...change }],
        scope: "everything",
      }).success,
    ).toBe(false);
  });

  it("takes a band at each end of its bounds, and a guide's address", () => {
    const ends = [
      { ...BAND, floorC: -60, ceilingC: -60 },
      { ...BAND, floorC: 60, ceilingC: 60 },
      {
        ...BAND,
        labelC: "−60–−55°",
        labelF: "−76–−67°",
        guidePublished: true,
        guideUrl: "https://dialed.run/guides/0-5c",
      },
    ];
    expect(
      bandsSchemas().everything.safeParse({ data: ends, scope: "everything" })
        .success,
    ).toBe(true);
  });

  it("holds the list to 120 bands", () => {
    const data = Array.from({ length: 121 }, () => BAND);
    const schema = bandsSchemas().everything;
    expect(schema.safeParse({ data, scope: "everything" }).success).toBe(false);
    expect(
      schema.safeParse({ data: data.slice(1), scope: "everything" }).success,
    ).toBe(true);
  });
});
