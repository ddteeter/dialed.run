import { describe, expect, it } from "vitest";
import { z } from "zod";

import { GARMENT_BRAND_MAX, GARMENT_NAME_MAX } from "../../src/lib/contracts";
import {
  apiIdSchema,
  apiInstant,
  apiInstantIfAny,
  apiNull,
  apiSchemaNames,
  CURSOR_MAX,
  cursorOf,
  limitSchema,
  named,
  onePieceSchemas,
  PAGE_MAX,
  pageQueryShape,
  pageSchema,
  pieceSchemas,
  piecesPageSchemas,
} from "../../src/lib/contracts/api-v1/reads";

/**
 * The read API's shapes (design 346 §Endpoints), pinned per scope: a
 * member added to a piece is given to a scope here, on purpose.
 */
const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

const PIECE = {
  id: AN_ID,
  name: "Shell",
  brand: "Tracksmith",
  model: "Harrier Half-Zip",
  category: "top",
  type: "jacket",
  retired: true,
  retiredAt: "2027-01-15T08:00:00.000Z",
  addedAt: "2026-12-01T08:00:00.000Z",
  onSharedRun: true,
  onPublicRun: false,
  closetPublic: false,
} as const;

const query = () => z.strictObject(pageQueryShape());

/**
The issues a refused query names: where, and zod's code for why.
*/
function cursorIssues(raw: unknown) {
  const parsed = query().safeParse(raw);
  return parsed.success
    ? []
    : parsed.error.issues.map(({ path, code }) => ({ path, code }));
}

describe("a piece", () => {
  it.each(["everything", "shared_and_public"] as const)(
    "under %s has these members and no other",
    (scope) => {
      const schema = pieceSchemas()[scope];
      expect(Object.keys(schema.shape)).toStrictEqual([
        "id",
        "name",
        "brand",
        "model",
        "category",
        "type",
        "retired",
        "retiredAt",
        "addedAt",
        "onSharedRun",
        "onPublicRun",
        "closetPublic",
      ]);
      expect(schema.parse(PIECE)).toStrictEqual(PIECE);
      // Added within /v1/, so a reader may not count on it.
      const before = Object.fromEntries(
        Object.entries(PIECE).filter(([key]) => key !== "retired"),
      );
      expect(schema.parse(before)).toStrictEqual(before);
      expect(schema.safeParse({ ...PIECE, notes: "x" }).success).toBe(false);
    },
  );

  it.each([
    ["a name past its limit", { name: "n".repeat(GARMENT_NAME_MAX + 1) }],
    ["a brand past its limit", { brand: "b".repeat(GARMENT_BRAND_MAX + 1) }],
    ["a model past its limit", { model: "m".repeat(121) }],
    ["a type past its limit", { type: "t".repeat(41) }],
    ["a category the closet has not", { category: "cape" }],
    ["an id that is no ULID", { id: "not-a-ulid-not-a-ulid-1234" }],
    ["an instant that is not ISO", { addedAt: "yesterday" }],
    ["an instant past its length", { addedAt: "2027-01-15T08:00:00.0000Z" }],
  ])("refuses %s", (_, change) => {
    expect(
      pieceSchemas().everything.safeParse({ ...PIECE, ...change }).success,
    ).toBe(false);
  });

  it("takes each limit exactly", () => {
    expect(
      pieceSchemas().everything.safeParse({
        ...PIECE,
        name: "n".repeat(GARMENT_NAME_MAX),
        brand: "b".repeat(GARMENT_BRAND_MAX),
        model: "m".repeat(120),
        type: "t".repeat(40),
      }).success,
    ).toBe(true);
  });
});

describe("the envelopes", () => {
  it("names its scope, and a page its next cursor or none", () => {
    const page = { data: [PIECE], next: cursorOf(AN_ID), scope: "everything" };
    expect(piecesPageSchemas().everything.parse(page)).toStrictEqual(page);
    const last = { data: [], scope: "shared_and_public" };
    expect(piecesPageSchemas().shared_and_public.parse(last)).toStrictEqual(
      last,
    );
    expect(
      piecesPageSchemas().everything.safeParse({ ...last, scope: "x" }).success,
    ).toBe(false);
    expect(piecesPageSchemas().shared_and_public.safeParse(page).success).toBe(
      false,
    );
    const one = { data: PIECE, scope: "everything" };
    expect(onePieceSchemas().everything.parse(one)).toStrictEqual(one);
    expect(onePieceSchemas().shared_and_public.safeParse(one).success).toBe(
      false,
    );
  });

  it("holds a page to PAGE_MAX pieces", () => {
    const data = Array.from({ length: PAGE_MAX + 1 }, () => PIECE);
    const schema = piecesPageSchemas().everything;
    expect(schema.safeParse({ data, scope: "everything" }).success).toBe(false);
    expect(
      schema.safeParse({ data: data.slice(1), scope: "everything" }).success,
    ).toBe(true);
  });

  it.each([
    ["at its length", "a".repeat(CURSOR_MAX), true],
    ["past its length", "a".repeat(CURSOR_MAX + 1), false],
    ["out of its alphabet", "a+b", false],
  ])("takes a next cursor %s: %s", (_, next, isTaken) => {
    const page = { data: [], next, scope: "everything" };
    expect(piecesPageSchemas().everything.safeParse(page).success).toBe(
      isTaken,
    );
  });
});

describe("an id", () => {
  it.each([
    [AN_ID, true],
    ["01J0ABCDEFGHJKMNPQRSTVWXY", false],
    ["01J0ABCDEFGHJKMNPQRSTVWXYZZ", false],
    ["01J0ABCDEFGHJKMNPQRSTVWXYI", false],
    ["01j0abcdefghjkmnpqrstvwxyz", false],
    ["x01J0ABCDEFGHJKMNPQRSTVWXY", false],
  ])("%s is one: %s", (id, isId) => {
    expect(apiIdSchema().safeParse(id).success).toBe(isId);
  });
});

describe("the page query", () => {
  it.each([
    AN_ID,
    "00000000000000000000000000",
    "ZZZZZZZZZZZZZZZZZZZZZZZZZZ",
    "7ZZZZZZZZZZZZZZZZZZZZZZZZZ",
  ])(
    "writes %s as 35 letters and digits, unpadded, and reads it back",
    (id) => {
      const cursor = cursorOf(id);
      expect(cursor).toMatch(/^[A-Za-z\d]{35}$/u);
      expect(query().parse({ cursor })).toStrictEqual({ cursor: id });
    },
  );

  it("reads a cursor with digits in it", () => {
    expect(cursorOf(AN_ID)).toMatch(/\d/u);
    expect(query().parse({ cursor: cursorOf(AN_ID) })).toStrictEqual({
      cursor: AN_ID,
    });
  });

  // Each row builds its cursor when the test runs, not while the file is
  // collected (#1844).
  it.each([
    [
      "the base64 of something not an id",
      () => cursorOf("abcdefghijklmnopqrstuvwxyz"),
      "invalid_format",
    ],
    ["one short", () => cursorOf(AN_ID).slice(1), "too_small"],
    ["one long", () => `${cursorOf(AN_ID)}A`, "too_big"],
    [
      "base64url's dash first",
      () => `-${cursorOf(AN_ID).slice(1)}`,
      "invalid_format",
    ],
    [
      "base64url's underscore last",
      () => `${cursorOf(AN_ID).slice(0, -1)}_`,
      "invalid_format",
    ],
    ["padded", () => `${cursorOf(AN_ID).slice(0, -1)}=`, "invalid_format"],
  ])("refuses a cursor that is %s, as cursor", (_, cursorFor, code) => {
    const cursor = cursorFor();
    expect(cursorIssues({ cursor })).toStrictEqual([
      { path: ["cursor"], code },
    ]);
  });

  it("refuses a cursor given twice", () => {
    const cursor = cursorOf(AN_ID);
    expect(query().safeParse({ cursor: [cursor, cursor] }).success).toBe(false);
  });

  it.each([
    ["1", 1],
    [String(PAGE_MAX), PAGE_MAX],
    ["007", 7],
  ])("reads a limit of %s", (limit, read) => {
    expect(query().parse({ limit })).toStrictEqual({ limit: read });
  });

  it.each([
    "0",
    String(PAGE_MAX + 1),
    "1000",
    "-1",
    "1.5",
    "ten",
    "",
    // Number() reads each of these as a whole number in range.
    "1e2",
    "0x1",
  ])("refuses a limit of %j", (limit) => {
    expect(query().safeParse({ limit }).success).toBe(false);
  });

  it("takes neither, and nothing else", () => {
    expect(query().parse({})).toStrictEqual({});
    expect(query().safeParse({ after: "x" }).success).toBe(false);
  });
});

describe("an instant", () => {
  it("is unix seconds as ISO 8601, to the millisecond", () => {
    expect(apiInstant(1_768_464_000)).toBe("2026-01-15T08:00:00.000Z");
  });

  it("is written when there is one, and left out when there is none", () => {
    expect(apiInstantIfAny(1_768_464_000)).toBe("2026-01-15T08:00:00.000Z");
    expect(apiInstantIfAny(undefined)).toBeUndefined();
  });
});

describe("a member with no value", () => {
  it("is JSON's null", () => {
    expect(apiNull()).toBeNull();
    expect(JSON.stringify({ guideUrl: apiNull() })).toBe('{"guideUrl":null}');
  });
});

describe("a page of anything", () => {
  it("is its items, its scope, and a next cursor held to the length it is given", () => {
    const schema = pageSchema("everything", z.literal("item"), 4);
    const page = { data: ["item"], next: "abcd", scope: "everything" };
    expect(schema.parse(page)).toStrictEqual(page);
    expect(schema.safeParse({ ...page, next: "abcde" }).success).toBe(false);
    expect(schema.safeParse({ ...page, next: "a+b" }).success).toBe(false);
    expect(schema.safeParse({ ...page, data: ["other"] }).success).toBe(false);
    expect(schema.safeParse({ ...page, total: 1 }).success).toBe(false);
    expect(
      schema.safeParse({ ...page, scope: "shared_and_public" }).success,
    ).toBe(false);
    const full = Array.from({ length: PAGE_MAX + 1 }, () => "item");
    expect(schema.safeParse({ ...page, data: full }).success).toBe(false);
    expect(schema.safeParse({ ...page, data: full.slice(1) }).success).toBe(
      true,
    );
  });

  it("reads a limit on its own as the page query does", () => {
    expect(limitSchema().parse("200")).toBe(200);
    expect(limitSchema().safeParse("201").success).toBe(false);
  });
});

describe("the names the document reads", () => {
  it("names each scope's piece once, for the page and the one piece alike", () => {
    const names = apiSchemaNames();
    const pieces = pieceSchemas(names);
    const page = z.toJSONSchema(piecesPageSchemas(pieces).everything, {
      metadata: names,
    });
    expect(page.properties?.data).toMatchObject({
      items: { $ref: "#/$defs/PieceRecordEverything" },
    });
    expect(Object.keys(page.$defs ?? {})).toStrictEqual([
      "PieceRecordEverything",
    ]);
    const one = z.toJSONSchema(onePieceSchemas(pieces).shared_and_public, {
      metadata: names,
    });
    expect(one.properties?.data).toStrictEqual({
      $ref: "#/$defs/PieceRecordSharedAndPublic",
    });
    expect(names.get(pieces.everything)).toStrictEqual({
      id: "PieceRecordEverything",
    });
    expect(names.get(pieces.shared_and_public)).toStrictEqual({
      id: "PieceRecordSharedAndPublic",
    });
  });

  it("are a registry of their own each time: a second build names its own schemas", () => {
    const first = apiSchemaNames();
    const second = apiSchemaNames();
    const piece = pieceSchemas(first).everything;
    expect(first.has(piece)).toBe(true);
    expect(second.has(piece)).toBe(false);
    expect(z.globalRegistry.has(piece)).toBe(false);
    expect(z.globalRegistry.has(pieceSchemas().everything)).toBe(false);
    expect(
      z.toJSONSchema(piecesPageSchemas().everything).$defs,
    ).toBeUndefined();
  });

  it("names a schema and hands the same one back", () => {
    const names = apiSchemaNames();
    const schema = z.string();
    expect(named(names, "Word", schema)).toBe(schema);
    expect(names.get(schema)).toStrictEqual({ id: "Word" });
  });
});
