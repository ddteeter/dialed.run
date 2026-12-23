import { describe, expect, it } from "vitest";
import { z } from "zod";

import { apiSchemaNames } from "../../src/lib/contracts/api-v1/reads";
import { operationRows } from "../../src/modules/api/operation-rows";

import { documentOf } from "./openapi-document";

/**
 * Every enum the API answers that may be null, in the table's own
 * document (design 383): it takes null, each value it names and one it
 * does not, and nothing of another type. Each is read twice, as it is
 * written and with its `null` as a member of its own, and the two take
 * the same values: the spelling is for Apple's Swift generator, which
 * leaves out a member written the second way.
 */

interface NullableEnum {
  readonly place: string;
  readonly values: readonly (string | number)[];
  readonly type: "string" | "number" | "integer";
}

const typeSchema = z.enum(["string", "number", "integer"]);

const valueSchema = z.union([z.string(), z.number()]);

const closedSchema = z.object({
  type: typeSchema,
  enum: z.array(valueSchema),
});

const besideSchema = z.strictObject({
  type: z.tuple([typeSchema, z.literal("null")]),
});

/**
What an enum that may be null is written as.
*/
const nullableEnumSchema = z.object({
  anyOf: z.tuple([closedSchema, besideSchema]),
});

/**
A union with a member that is null and nothing else.
*/
function bareNullSchema() {
  return z.object({
    anyOf: z
      .array(z.unknown())
      .refine((members) =>
        members.some((member) => JSON.stringify(member) === '{"type":"null"}'),
      ),
  });
}

/**
Every node under `value`, with where it is.
*/
function nodesUnder(value: unknown, at = "#"): [string, unknown][] {
  if (typeof value !== "object" || value === null) return [];
  return [
    [at, value],
    ...Object.entries(value).flatMap(([key, child]) =>
      nodesUnder(child, `${at}/${key}`),
    ),
  ];
}

function answeredNodes(): [string, unknown][] {
  const names = apiSchemaNames();
  return nodesUnder(documentOf(operationRows(names), names).components.schemas);
}

function nullableEnums(): NullableEnum[] {
  return answeredNodes().flatMap(([place, node]) => {
    const read = nullableEnumSchema.safeParse(node);
    const found: NullableEnum[] = [];
    if (read.success) {
      const [closed, beside] = read.data.anyOf;
      found.push({ place, values: closed.enum, type: beside.type[0] });
    }
    return found;
  });
}

/**
Which of `asked`, each as it is on the wire, a schema written as `written` takes.
*/
function takenBy(
  written: Parameters<typeof z.fromJSONSchema>[0],
  asked: readonly string[],
): boolean[] {
  const reader = z.fromJSONSchema(written);
  return asked.map((text) => reader.safeParse(JSON.parse(text)).success);
}

describe("an enum the API answers that may be null", () => {
  it("takes null, its own values and a later one, spelled either way", () => {
    const found = nullableEnums();
    const places = found.map(({ place }) => place);

    expect(places).toContain("#/ClosetPieceSummary/properties/layer");
    for (const { place, values, type } of found) {
      const closed = { type, enum: [...values] };
      const isText = type === "string";
      const later = isText ? "a later value" : 99;
      const taken = [
        "null",
        ...[...values, later].map((value) => JSON.stringify(value)),
      ];
      const refused = [isText ? "7" : '"7"', "true", "{}", "[]"];
      const asked = [...taken, ...refused];
      const verdicts = [...taken.map(() => true), ...refused.map(() => false)];

      expect(
        takenBy({ anyOf: [closed, { type: [type, "null"] }] }, asked),
        place,
      ).toStrictEqual(verdicts);
      expect(
        takenBy(
          { anyOf: [{ anyOf: [closed, { type }] }, { type: "null" }] },
          asked,
        ),
        `${place}, its null a member of its own`,
      ).toStrictEqual(verdicts);
    }
  });

  it("is never written with a null of its own, which the Swift generator drops", () => {
    const bare = answeredNodes()
      .filter(([, node]) => bareNullSchema().safeParse(node).success)
      .map(([place]) => place);

    expect(bare).toStrictEqual([]);
    expect(
      bareNullSchema().safeParse({
        anyOf: [{ type: "string" }, { type: "null" }],
      }).success,
    ).toBe(true);
  });
});
