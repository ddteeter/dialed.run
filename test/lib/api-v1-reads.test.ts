import { describe, expect, it } from "vitest";
import { z } from "zod";

import { GARMENT_BRAND_MAX, GARMENT_NAME_MAX } from "../../src/lib/contracts";
import {
  apiIdSchema,
  apiInstant,
  CURSOR_MAX,
  cursorOf,
  onePieceSchemas,
  PAGE_MAX,
  pageQueryShape,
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
  retiredAt: "2027-01-15T08:00:00.000Z",
  addedAt: "2026-12-01T08:00:00.000Z",
  onSharedRun: true,
  onPublicRun: false,
  closetPublic: false,
} as const;

const query = () => z.strictObject(pageQueryShape());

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
        "retiredAt",
        "addedAt",
        "onSharedRun",
        "onPublicRun",
        "closetPublic",
      ]);
      expect(schema.parse(PIECE)).toStrictEqual(PIECE);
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
  it("reads a cursor back to the id it names, unpadded base64url", () => {
    const cursor = cursorOf("01J0ABCDEFGHJKMNPQRSTVWX??");
    expect(cursor).toMatch(/^[\w-]+$/u);
    const id = "01J0ABCDEFGHJKMNPQRSTVWX>~";
    expect(cursorOf(id)).not.toMatch(/[+/=]/u);
    expect(query().parse({ cursor: cursorOf(AN_ID) })).toStrictEqual({
      cursor: AN_ID,
    });
    expect(cursorOf(AN_ID)).toHaveLength(35);
  });

  it.each([
    ["no id", { cursor: cursorOf("not an id") }],
    ["not base64", { cursor: "%%%" }],
    ["base64 that decodes to nothing whole", { cursor: "a" }],
    ["past its length", { cursor: "a".repeat(CURSOR_MAX + 1) }],
    ["given twice", { cursor: [cursorOf(AN_ID), cursorOf(AN_ID)] }],
  ])("refuses a cursor that is %s", (_, raw) => {
    expect(query().safeParse(raw).success).toBe(false);
  });

  it.each([
    ["1", 1],
    [String(PAGE_MAX), PAGE_MAX],
    ["007", 7],
  ])("reads a limit of %s", (limit, read) => {
    expect(query().parse({ limit })).toStrictEqual({ limit: read });
  });

  it.each(["0", String(PAGE_MAX + 1), "1000", "-1", "1.5", "ten", ""])(
    "refuses a limit of %j",
    (limit) => {
      expect(query().safeParse({ limit }).success).toBe(false);
    },
  );

  it("takes neither, and nothing else", () => {
    expect(query().parse({})).toStrictEqual({});
    expect(query().safeParse({ after: "x" }).success).toBe(false);
  });
});

describe("an instant", () => {
  it("is unix seconds as ISO 8601, to the millisecond", () => {
    expect(apiInstant(1_768_464_000)).toBe("2026-01-15T08:00:00.000Z");
  });
});
