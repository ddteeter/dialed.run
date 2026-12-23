import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { DocumentedRow } from "../../src/modules/api/openapi";

import {
  answering,
  answersOf,
  closedPlaces,
  documentOf,
} from "./openapi-document";

/**
 * What the API answers is open (design 371, B2): a client built today
 * reads an enum value a later deploy adds. The rows are made for the
 * test; the table's own document is held to the same scan by
 * `openapi-drift.test.ts`.
 */

const kind = z.enum(["a", "b"]);

/**
`kind` as an answer writes it: its values, or any other string.
*/
const OPEN_KIND = {
  anyOf: [{ type: "string", enum: ["a", "b"] }, { type: "string" }],
};

describe("an enum the API answers", () => {
  it("takes any value of its type beside its own", () => {
    expect(answersOf(z.strictObject({ kind }))).toStrictEqual({
      Thing: {
        type: "object",
        properties: { kind: OPEN_KIND },
        required: ["kind"],
      },
    });
  });

  it("is open as a number too", () => {
    expect(answersOf(z.literal([1, 2]))).toStrictEqual({
      Thing: { anyOf: [{ type: "number", enum: [1, 2] }, { type: "number" }] },
    });
  });

  it("takes anything where its values are of several types", () => {
    expect(answersOf(z.literal(["a", 1]))).toStrictEqual({
      Thing: { anyOf: [{ enum: ["a", 1] }, {}] },
    });
  });

  it.each([
    ["a list's items", z.array(kind), { type: "array", items: OPEN_KIND }],
    [
      "a tuple's members",
      z.tuple([kind, z.string()]),
      {
        type: "array",
        prefixItems: [OPEN_KIND, { type: "string" }],
        items: false,
        minItems: 2,
        maxItems: 2,
      },
    ],
    [
      "a tuple's rest",
      z.tuple([z.string()], kind),
      {
        type: "array",
        prefixItems: [{ type: "string" }],
        items: OPEN_KIND,
        minItems: 1,
      },
    ],
    [
      "a record's values",
      z.record(z.string(), kind),
      {
        type: "object",
        propertyNames: { type: "string" },
        additionalProperties: OPEN_KIND,
      },
    ],
    [
      "a union's members",
      z.union([kind, z.number().max(4)]),
      { anyOf: [OPEN_KIND, { type: "number", maximum: 4 }] },
    ],
    [
      "an intersection's members",
      z.string().max(3).and(kind),
      { allOf: [{ type: "string", maxLength: 3 }, OPEN_KIND] },
    ],
    [
      "an enum that may be null, its null in the type beside it",
      kind.nullable().describe("Why."),
      {
        anyOf: [
          { type: "string", enum: ["a", "b"] },
          { type: ["string", "null"] },
        ],
        description: "Why.",
      },
    ],
    [
      "an enum of numbers that may be null",
      z.literal([1, 2]).nullable(),
      {
        anyOf: [{ type: "number", enum: [1, 2] }, { type: ["number", "null"] }],
      },
    ],
    [
      "an enum of several types that may be null, which has no one type",
      z.literal(["a", 1]).nullable(),
      { anyOf: [{ anyOf: [{ enum: ["a", 1] }, {}] }, { type: "null" }] },
    ],
    [
      "a union of no enum that may be null",
      z.union([z.string().max(3), z.number()]).nullable(),
      {
        anyOf: [
          { anyOf: [{ type: "string", maxLength: 3 }, { type: "number" }] },
          { type: "null" },
        ],
      },
    ],
  ])("is open in %s", (_, response, thing) => {
    expect(answersOf(response)).toStrictEqual({ Thing: thing });
  });
});

/**
A token's list that takes an enum and answers one, in a page of rows.
*/
function listing(): DocumentedRow {
  const row = z.strictObject({ kind, was: kind.nullable() });
  const page = <Scope extends string>(scope: Scope) =>
    z.strictObject({ data: z.array(row), scope: z.literal(scope) });
  return {
    id: "things",
    path: "/v1/things",
    scheme: "apiToken",
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({ kind: kind.optional() }),
    response: {
      everything: page("everything"),
      shared_and_public: page("shared_and_public"),
    },
  };
}

describe("the document", () => {
  it("answers nothing a later deploy's answer would be refused at", () => {
    const document = documentOf([
      answering(z.strictObject({ kind })),
      listing(),
    ]);

    expect(closedPlaces(document.components.schemas)).toStrictEqual([]);
    expect(
      closedPlaces(
        Object.values(document.paths).map(({ get }) => get?.responses),
      ),
    ).toStrictEqual([]);
  });

  it("keeps closed what a caller sends", () => {
    const { parameters } =
      documentOf([listing()]).paths["/v1/things"]?.get ?? {};

    expect(parameters).toStrictEqual([
      {
        name: "kind",
        in: "query",
        required: false,
        schema: { type: "string", enum: ["a", "b"] },
      },
      {
        name: "If-None-Match",
        in: "header",
        required: false,
        schema: { type: "string" },
      },
    ]);
    expect(closedPlaces(parameters)).toStrictEqual(["#/0/schema"]);
  });
});

describe("the scan", () => {
  it.each([
    ["an enum with nothing beside it", { enum: ["a"] }, ["#"]],
    ["a oneOf with nothing beside it", { oneOf: [{}] }, ["#"]],
    [
      "an enum beside another type's values",
      { anyOf: [{ type: "string", enum: ["a"] }, { type: "number" }] },
      ["#/anyOf/0"],
    ],
    [
      "an enum that is one of three",
      { anyOf: [{ type: "string", enum: ["a"] }, { type: "string" }, {}] },
      ["#/anyOf/0"],
    ],
    [
      "an object closed to other members",
      { items: { type: "object", additionalProperties: false } },
      ["#/items/additionalProperties"],
    ],
    [
      "an enum under a member, by the member's name",
      { properties: { kind: { enum: ["a"] } } },
      ["#/properties/kind"],
    ],
  ])("finds %s", (_, schema, places) => {
    expect(closedPlaces(schema)).toStrictEqual(places);
  });

  it.each([
    ["a member named enum", { properties: { enum: { type: "string" } } }],
    ["a member named oneOf", { properties: { oneOf: { type: "string" } } }],
    ["an enum beside any of its type", OPEN_KIND],
    [
      "an enum beside any of its type or null",
      {
        anyOf: [{ type: "string", enum: ["a"] }, { type: ["string", "null"] }],
      },
    ],
    ["a oneOf beside anything", { anyOf: [{ oneOf: [{}] }, {}] }],
    ["an object open to other members", { additionalProperties: {} }],
  ])("passes %s", (_, schema) => {
    expect(closedPlaces(schema)).toStrictEqual([]);
  });
});
