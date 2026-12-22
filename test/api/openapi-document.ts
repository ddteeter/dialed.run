import { z } from "zod";

import type { ApiSchemaNames } from "../../src/lib/contracts/api-v1/reads";
import {
  openApiDocument,
  type DocumentedRow,
} from "../../src/modules/api/openapi";

/**
 * What the `/v1` contract's tests share (design 371): the document as
 * they read it, a row made for one answer, and the scan for what a later
 * deploy's answer would be refused at.
 */

const responseSchema = z.strictObject({
  description: z.string(),
  headers: z.unknown().optional(),
  content: z.unknown().optional(),
});
const operationSchema = z.strictObject({
  operationId: z.string(),
  parameters: z.array(z.unknown()),
  requestBody: z.unknown().optional(),
  security: z.unknown(),
  responses: z.record(z.string(), responseSchema),
});
const pathItemSchema = z.strictObject({
  get: operationSchema.optional(),
  post: operationSchema.optional(),
});
const nodeSchema = z.record(z.string(), z.unknown());
const listSchema = z.array(z.unknown());
const componentsSchema = z.strictObject({
  schemas: z.record(z.string(), nodeSchema),
  securitySchemes: z.unknown(),
});
/**
The document: every member the tests name, and no more.
*/
const documentSchema = z.object({
  openapi: z.string(),
  info: z.unknown(),
  servers: z.unknown(),
  paths: z.record(z.string(), pathItemSchema),
  components: componentsSchema,
});

export function documentOf(
  rows: readonly DocumentedRow[],
  names?: ApiSchemaNames,
) {
  return documentSchema.parse(openApiDocument(rows, names));
}

/**
A row with no token and no parameters, made to answer `response`.
*/
export function answering(response: z.ZodType): DocumentedRow {
  return {
    id: "thing",
    path: "/v1/thing",
    scheme: "none",
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({}),
    response,
  };
}

/**
The components a row answering `response` adds: `Thing`, and any it names.
*/
export function answersOf(response: z.ZodType) {
  const { schemas } = documentOf([answering(response)]).components;
  return Object.fromEntries(
    Object.entries(schemas).filter(([name]) => name !== "Problem"),
  );
}

/**
 * Whether `beside` is what an open enum or `oneOf` has beside it: any
 * value of the closed schema's type, or that or null, or anything.
 */
function isOpenBeside(closed: unknown, beside: unknown): boolean {
  const type = nodeSchema.safeParse(closed).data?.type;
  return [{ type }, { type: [type, "null"] }, {}]
    .map((open) => JSON.stringify(open))
    .includes(JSON.stringify(beside));
}

/**
 * The places under one keyword. A `properties` map's names are members,
 * not keywords; the first of an `anyOf` of two is open when the second
 * takes more.
 */
function closedUnder(key: string, child: unknown, at: string) {
  const here = `${at}/${key}`;
  if (key === "properties") {
    return Object.entries(nodeSchema.parse(child)).flatMap(([name, member]) =>
      closedPlaces(member, `${here}/${name}`),
    );
  }
  if (key === "anyOf") {
    const members = listSchema.parse(child);
    const isOpen = members.length === 2 && isOpenBeside(members[0], members[1]);
    return members.flatMap((member, index) =>
      closedPlaces(member, `${here}/${String(index)}`, isOpen && index === 0),
    );
  }
  return closedPlaces(child, here);
}

/**
 * Every place under `value` that would refuse what a later deploy
 * answers: an object closed to other members, and an enum or a `oneOf`
 * with nothing beside it. Each is a path from `at`.
 */
export function closedPlaces(
  value: unknown,
  at = "#",
  isBesideMore = false,
): readonly string[] {
  const list = listSchema.safeParse(value);
  if (list.success) {
    return list.data.flatMap((item, index) =>
      closedPlaces(item, `${at}/${String(index)}`),
    );
  }
  const node = nodeSchema.safeParse(value);
  if (!node.success) {
    return [];
  }
  const isClosed = "enum" in node.data || "oneOf" in node.data;
  return [
    ...(isClosed && !isBesideMore ? [at] : []),
    ...(node.data.additionalProperties === false
      ? [`${at}/additionalProperties`]
      : []),
    ...Object.entries(node.data).flatMap(([key, child]) =>
      closedUnder(key, child, at),
    ),
  ];
}
