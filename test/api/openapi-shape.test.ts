import { describe, expect, it } from "vitest";
import { z } from "zod";

import { openApiDocument } from "../../src/modules/api/openapi";

import {
  answering,
  answersOf,
  closedPlaces,
  documentOf,
} from "./openapi-document";

/**
 * The shapes an answer's schema is written in for a generated client
 * (design 371, B2): an object open to other members, null beside a type,
 * a discriminated union as components. The rows are made for the test,
 * and none is in the table. No generator has run over these shapes.
 */

describe("an object the API answers", () => {
  it("takes members it does not name, at every depth", () => {
    const inner = z.strictObject({ id: z.string() });
    const outer = z.strictObject({ data: z.array(inner), one: inner });

    expect(answersOf(outer)).toStrictEqual({
      Thing: {
        type: "object",
        properties: {
          data: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "string" } },
              required: ["id"],
            },
          },
          one: {
            type: "object",
            properties: { id: { type: "string" } },
            required: ["id"],
          },
        },
        required: ["data", "one"],
      },
    });
  });

  it("keeps what it says of its other members", () => {
    const counted = z.strictObject({ id: z.string() }).catchall(z.number());

    expect(answersOf(counted)).toStrictEqual({
      Thing: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
        additionalProperties: { type: "number" },
      },
    });
  });
});

describe("an answer that may be null", () => {
  it.each([
    [
      "a string, with its bounds and its words",
      z.string().max(5).nullable().describe("Why."),
      { type: ["string", "null"], maxLength: 5, description: "Why." },
    ],
    [
      "an object, itself opened",
      z.strictObject({ id: z.string() }).nullable(),
      {
        type: ["object", "null"],
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    ],
    [
      "a list",
      z.array(z.string()).nullable(),
      { type: ["array", "null"], items: { type: "string" } },
    ],
  ])("says null beside its type: %s", (_, response, thing) => {
    expect(answersOf(response)).toStrictEqual({ Thing: thing });
  });

  it.each([
    [
      "three",
      z.union([z.string().max(3), z.null(), z.number()]),
      {
        anyOf: [
          { type: "string", maxLength: 3 },
          { type: "null" },
          { type: "number" },
        ],
      },
    ],
    [
      "two, neither null",
      z.union([z.string().max(3), z.number().max(4)]),
      {
        anyOf: [
          { type: "string", maxLength: 3 },
          { type: "number", maximum: 4 },
        ],
      },
    ],
    [
      "null and what has no one type",
      z.xor([z.string(), z.number()]).nullable(),
      {
        anyOf: [
          { anyOf: [{ oneOf: [{ type: "string" }, { type: "number" }] }, {}] },
          { type: "null" },
        ],
      },
    ],
  ])("keeps a union of %s as it is", (_, response, thing) => {
    expect(answersOf(response)).toStrictEqual({ Thing: thing });
  });
});

/**
A union shaped as the garment contract's is: told apart by `category`.
*/
function garment() {
  return z.discriminatedUnion("category", [
    z.strictObject({
      category: z.literal("top"),
      sleeve: z.enum(["short", "long"]).nullable(),
    }),
    z.strictObject({ category: z.literal("arm_sleeves") }),
  ]);
}

const TOP = {
  type: "object",
  properties: {
    category: { type: "string", const: "top" },
    sleeve: {
      anyOf: [
        {
          anyOf: [
            { type: "string", enum: ["short", "long"] },
            { type: "string" },
          ],
        },
        { type: "null" },
      ],
    },
  },
  required: ["category", "sleeve"],
};
const ARM_SLEEVES = {
  type: "object",
  properties: { category: { type: "string", const: "arm_sleeves" } },
  required: ["category"],
};

/**
Members a union may hold that do not say one string value.
*/
const one = z.strictObject({ kind: z.literal("c") });
const several = z.strictObject({ kind: z.enum(["a", "b"]) });
const numbered = z.strictObject({ kind: z.literal(1) });
const nested = z.discriminatedUnion("kind", [one]);

/**
A scope's answer that holds a garment, and a member of a union that does.
*/
function holding<Scope extends string>(scope: Scope) {
  return z.strictObject({ data: garment(), scope: z.literal(scope) });
}
const front = z.strictObject({ side: z.literal("front"), layer: garment() });
const back = z.strictObject({ side: z.literal("back"), layer: garment() });

describe("a discriminated union the API answers", () => {
  it("is its members as components, told apart by what each says, or a later member", () => {
    const answers = answersOf(garment());

    expect(answers).toStrictEqual({
      ThingTop: TOP,
      ThingArmSleeves: ARM_SLEEVES,
      Thing: {
        anyOf: [
          {
            oneOf: [
              { $ref: "#/components/schemas/ThingTop" },
              { $ref: "#/components/schemas/ThingArmSleeves" },
            ],
            discriminator: {
              propertyName: "category",
              mapping: {
                top: "#/components/schemas/ThingTop",
                arm_sleeves: "#/components/schemas/ThingArmSleeves",
              },
            },
          },
          {},
        ],
      },
    });
    expect(Object.keys(answers)).toStrictEqual([
      "ThingTop",
      "ThingArmSleeves",
      "Thing",
    ]);
    expect(closedPlaces(answers)).toStrictEqual([]);
  });

  it("names a member for the place the union is at", () => {
    const row = z.strictObject({ worn_with: garment().nullable() });
    const answers = answersOf(z.strictObject({ data: z.array(row) }));

    expect(Object.keys(answers)).toStrictEqual([
      "ThingDataWornWithTop",
      "ThingDataWornWithArmSleeves",
      "Thing",
    ]);
    expect(answers.ThingDataWornWithTop).toStrictEqual(TOP);
    expect(answers.Thing).toStrictEqual({
      type: "object",
      properties: {
        data: {
          type: "array",
          items: {
            type: "object",
            properties: {
              worn_with: {
                anyOf: [
                  {
                    anyOf: [
                      {
                        oneOf: [
                          { $ref: "#/components/schemas/ThingDataWornWithTop" },
                          {
                            $ref: "#/components/schemas/ThingDataWornWithArmSleeves",
                          },
                        ],
                        discriminator: {
                          propertyName: "category",
                          mapping: {
                            top: "#/components/schemas/ThingDataWornWithTop",
                            arm_sleeves:
                              "#/components/schemas/ThingDataWornWithArmSleeves",
                          },
                        },
                      },
                      {},
                    ],
                  },
                  { type: "null" },
                ],
              },
            },
            required: ["worn_with"],
          },
        },
      },
      required: ["data"],
    });
  });

  it.each([
    ["says several values", z.discriminatedUnion("kind", [several, one])],
    ["says a number", z.discriminatedUnion("kind", [numbered])],
    ["is a union itself", z.discriminatedUnion("kind", [nested])],
  ])("refuses a member that %s", (_, union) => {
    const row = answering(union);

    expect(() => openApiDocument([row])).toThrow(
      new TypeError("Thing: a member of its union does not say its kind"),
    );
  });

  it("names what two of its members hold at one place apart", () => {
    const answers = answersOf(z.discriminatedUnion("side", [front, back]));

    expect(Object.keys(answers)).toStrictEqual([
      "ThingFrontLayerTop",
      "ThingFrontLayerArmSleeves",
      "ThingFront",
      "ThingBackLayerTop",
      "ThingBackLayerArmSleeves",
      "ThingBack",
      "Thing",
    ]);
    expect(answers.ThingBackLayerTop).toStrictEqual(TOP);
    expect(answers.ThingBack).toStrictEqual({
      type: "object",
      properties: {
        side: { type: "string", const: "back" },
        layer: {
          anyOf: [
            {
              oneOf: [
                { $ref: "#/components/schemas/ThingBackLayerTop" },
                { $ref: "#/components/schemas/ThingBackLayerArmSleeves" },
              ],
              discriminator: {
                propertyName: "category",
                mapping: {
                  top: "#/components/schemas/ThingBackLayerTop",
                  arm_sleeves: "#/components/schemas/ThingBackLayerArmSleeves",
                },
              },
            },
            {},
          ],
        },
      },
      required: ["side", "layer"],
    });
    expect(closedPlaces(answers)).toStrictEqual([]);
  });

  it("names what a token's answers hold under each scope", () => {
    const { schemas } = documentOf([
      {
        id: "thing",
        path: "/v1/thing",
        scheme: "apiToken",
        problems: [],
        params: z.strictObject({}),
        query: z.strictObject({}),
        response: {
          everything: holding("everything"),
          shared_and_public: holding("shared_and_public"),
        },
      },
    ]).components;

    expect(Object.keys(schemas)).toStrictEqual([
      "Problem",
      "ThingEverythingDataTop",
      "ThingEverythingDataArmSleeves",
      "ThingEverything",
      "ThingSharedAndPublicDataTop",
      "ThingSharedAndPublicDataArmSleeves",
      "ThingSharedAndPublic",
    ]);
    expect(schemas.ThingSharedAndPublicDataTop).toStrictEqual(TOP);
    expect(closedPlaces(schemas)).toStrictEqual([]);
  });

  it("leaves alone a discriminator named on what is no union", () => {
    const tagged = z
      .strictObject({ kind: z.string() })
      .meta({ discriminator: { propertyName: "kind" } });

    expect(answersOf(tagged)).toStrictEqual({
      Thing: {
        type: "object",
        properties: { kind: { type: "string" } },
        required: ["kind"],
        discriminator: { propertyName: "kind" },
      },
    });
  });

  it("refuses two at one place that share a value", () => {
    const row = answering(z.tuple([garment(), garment()]));

    expect(() => openApiDocument([row])).toThrow(
      new Error("two components are named ThingTop"),
    );
  });
});

describe("a union that does not say what tells its members apart", () => {
  it("keeps its members where they are, and takes anything beside them", () => {
    const byId = z.strictObject({ id: z.string() });
    const byName = z.strictObject({ name: z.string() });

    expect(answersOf(z.xor([byId, byName]))).toStrictEqual({
      Thing: {
        anyOf: [
          {
            oneOf: [
              {
                type: "object",
                properties: { id: { type: "string" } },
                required: ["id"],
              },
              {
                type: "object",
                properties: { name: { type: "string" } },
                required: ["name"],
              },
            ],
          },
          {},
        ],
      },
    });
  });
});
