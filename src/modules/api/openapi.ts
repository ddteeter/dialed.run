/**
 * The `/v1` contract as an OpenAPI 3.1 document (design 371), assembled
 * from the operation table's rows: what each row takes and answers, read
 * from the row's own schemas with `z.toJSONSchema` (draft 2020-12, the
 * dialect OpenAPI 3.1 speaks), so the document cannot say what the API
 * does not parse.
 *
 * Pure, and it reads no `env`: the rows are handed in. The table itself
 * reaches `env`, so only workerd can load it, and
 * `test/api/openapi-drift.test.ts` is what assembles the committed
 * `openapi/v1.json`.
 *
 * - A path's `:pieceId` is written `{pieceId}`; a row's `id` is its
 *   `operationId`.
 * - A parameter is written from its schema's output side where zod can
 *   represent it (a digit string piped to a number is an integer with
 *   its bounds: what a caller means), and from its input side where it
 *   cannot (a cursor's decode: what a caller sends).
 * - A row's answer is a component named for the row. A token's row
 *   answers one schema per scope, each a component, told apart by the
 *   `scope` member each must carry.
 * - A row documents the problems its scheme's frame can answer, by
 *   status, each a `Problem`.
 * - What the API answers is written open, for a client built today to
 *   read an answer a later deploy extends: an object takes members it
 *   does not name, an enum any value of its type, a `oneOf` anything
 *   beside its members. What a caller sends stays closed. A
 *   discriminated union's members are components, told apart by a
 *   `discriminator`; a schema of one type that may be null says `null`
 *   beside its type.
 *   Whether a client generator reads these as meant is not proven: none
 *   has run over the document (design 371).
 */
import { z } from "zod";

import { API_ORIGIN } from "../../lib/api-origin";
import {
  apiTokenScopes,
  type ApiTokenScope,
} from "../../lib/contracts/api-tokens";
import { API_VERSION } from "../../lib/contracts/api-v1/meta";
import {
  API_PROBLEMS,
  apiProblemSchema,
  type ApiProblemCode,
} from "../../lib/contracts/api-v1/problems";

type JsonSchema = z.core.JSONSchema.BaseSchema;

/**
A schema where JSON Schema lets one stand: an object, or `true` or `false`.
*/
type Node = z.core.JSONSchema._JSONSchema;

/**
What the assembler reads of any row.
*/
interface Documented {
  readonly id: string;
  readonly path: string;
  readonly params: z.ZodType;
  readonly query: z.ZodType;
}

/**
 * A row as the document needs it: the table's rows, less their handlers.
 * A row with no token answers one schema; a token's row, one per scope.
 */
export type DocumentedRow =
  | (Documented & {
      readonly scheme: "none";
      readonly response: z.ZodType;
    })
  | (Documented & {
      readonly scheme: "apiToken";
      readonly response: Readonly<Record<ApiTokenScope, z.ZodType>>;
    });

interface Reference {
  readonly $ref: string;
}

/**
Names a component and answers the reference to it.
*/
type Define = (name: string, schema: JsonSchema) => Reference;

interface Parameter {
  readonly name: string;
  readonly in: "path" | "query";
  readonly required: boolean;
  readonly schema: unknown;
}

/**
`shared_and_public` → `SharedAndPublic`; `pieceRuns` → `PieceRuns`.
*/
function pascal(word: string): string {
  return word
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/**
A schema as a component holds it: without the dialect zod stamps on a root.
*/
function bare(schema: JsonSchema): JsonSchema {
  const copy = { ...schema };
  delete copy.$schema;
  return copy;
}

/**
An object schema's members; anything else is refused, as no row may be.
*/
function membersOf(
  schema: JsonSchema,
  what: string,
): NonNullable<JsonSchema["properties"]> {
  if (schema.properties === undefined) {
    throw new TypeError(`${what} is not an object`);
  }
  return schema.properties;
}

/**
 * A row's path parameters or its query, one parameter per member of its
 * strict object. A path's are always required; a query's when its schema
 * says so.
 */
function parametersOf(
  row: Documented,
  place: Parameter["in"],
): readonly Parameter[] {
  const schema = place === "path" ? row.params : row.query;
  const what = `${row.id}: its ${place} schema`;
  const sent = z.toJSONSchema(schema, { io: "input" });
  // The members whose output side zod cannot write, by name: each is
  // told at `["properties", name, …]`, and written as anything.
  const unwritable = new Set<unknown>();
  const read = z.toJSONSchema(schema, {
    unrepresentable: ({ path }) => {
      unwritable.add(path[1]);
      return {};
    },
  });
  const sides = { sent: membersOf(sent, what), read: membersOf(read, what) };
  const required = new Set(sent.required);
  return Object.entries(sides.sent).map(([name, sentSide]) => ({
    name,
    in: place,
    required: place === "path" || required.has(name),
    schema: unwritable.has(name) ? sentSide : sides.read[name],
  }));
}

/**
 * The problems a scheme's frame can answer for any of its rows: an
 * exhaustive switch with no default, so a new scheme does not compile
 * until it says. `NOT_FOUND` is a row's own, added for a path that names
 * a thing.
 */
function frameProblems(
  scheme: DocumentedRow["scheme"],
): readonly ApiProblemCode[] {
  switch (scheme) {
    case "none": {
      return ["INVALID_REQUEST", "INTERNAL"];
    }
    case "apiToken": {
      return [
        "INVALID_REQUEST",
        "INVALID_TOKEN",
        "TOKEN_REVOKED",
        "TOKEN_EXPIRED",
        "ACCOUNT_UNAVAILABLE",
        "RATE_LIMITED",
        "INTERNAL",
      ];
    }
  }
}

/**
What a row's operation asks for: nothing, or a bearer token.
*/
function securityOf(
  scheme: DocumentedRow["scheme"],
): readonly Readonly<Record<string, readonly string[]>>[] {
  switch (scheme) {
    case "none": {
      return [];
    }
    case "apiToken": {
      return [{ apiToken: [] }];
    }
  }
}

/**
 * An answer's schema as zod writes it, and what zod knows that JSON
 * Schema has no word for: the member a discriminated union's options are
 * told apart by, said the OpenAPI way.
 */
function answerSchema(schema: z.ZodType): JsonSchema {
  return bare(
    z.toJSONSchema(schema, {
      override: ({ zodSchema, jsonSchema }) => {
        if (zodSchema instanceof z.core.$ZodDiscriminatedUnion) {
          jsonSchema.discriminator = {
            propertyName: zodSchema._zod.def.discriminator,
          };
        }
      },
    }),
  );
}

/**
One schema or a list of them, each through `open`.
*/
function through(child: Node[], open: (node: Node) => Node): Node[];
function through(
  child: Node | Node[],
  open: (node: Node) => Node,
): Node | Node[];
function through(
  child: Node | Node[],
  open: (node: Node) => Node,
): Node | Node[] {
  return Array.isArray(child) ? child.map((node) => open(node)) : open(child);
}

/**
 * A copy of `schema` with each schema it holds through `open`: its
 * members (each at a place named for it), its items, a tuple's, a
 * record's values, and the members of a union or an intersection.
 */
function withChildren(
  schema: JsonSchema,
  place: string,
  open: (child: JsonSchema, place: string) => JsonSchema,
): JsonSchema {
  const node = (child: Node, at = place): Node =>
    typeof child === "boolean" ? child : open(child, at);
  const copy = { ...schema };
  if (schema.properties !== undefined) {
    copy.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, member]) => [
        name,
        node(member, `${place}${pascal(name)}`),
      ]),
    );
  }
  if (schema.items !== undefined) {
    copy.items = through(schema.items, node);
  }
  if (schema.prefixItems !== undefined) {
    copy.prefixItems = through(schema.prefixItems, node);
  }
  if (schema.additionalProperties !== undefined) {
    copy.additionalProperties = node(schema.additionalProperties);
  }
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const members = schema[key];
    if (members !== undefined) {
      copy[key] = members.map((member) => open(member, place));
    }
  }
  return copy;
}

/**
 * A `oneOf` that says what its members are told apart by: each member a
 * component named for the place and its value, and the `discriminator`
 * mapping each value to its component. A member is opened at its own
 * name, so what two members hold at one place is named apart. A member
 * that does not say one value is refused. Anything else is left as it
 * is, a `oneOf` that says nothing among it.
 */
function told(union: JsonSchema, place: string, define: Define): JsonSchema {
  const said = z
    .object({ propertyName: z.string() })
    .safeParse(union.discriminator);
  const members = union.oneOf;
  if (members === undefined || !said.success) {
    return union;
  }
  const { propertyName } = said.data;
  const components = members.map((member) => {
    const says = member.properties?.[propertyName];
    if (typeof says !== "object" || typeof says.const !== "string") {
      throw new TypeError(
        `${place}: a member of its union does not say its ${propertyName}`,
      );
    }
    const name = `${place}${pascal(says.const)}`;
    const { $ref } = define(name, opened(member, name, define));
    return [says.const, $ref] as const;
  });
  return {
    ...union,
    oneOf: components.map(([, $ref]) => ({ $ref })),
    discriminator: { propertyName, mapping: Object.fromEntries(components) },
  };
}

/**
 * A schema of one type that may be null, as OpenAPI 3.1 writes it:
 * `null` beside its type. Anything else in an `anyOf` keeps it: a union
 * of more, and an enum or a `oneOf` that may be null, which has no one
 * type once it is open.
 */
function nullInType(
  schema: JsonSchema,
  members: readonly JsonSchema[],
): JsonSchema {
  const types = members.map((member) => member.type);
  if (
    types.length !== 2 ||
    types[1] !== "null" ||
    typeof types[0] !== "string"
  ) {
    return schema;
  }
  const merged: JsonSchema = {
    ...schema,
    ...members[0],
    type: [types[0], "null"],
  };
  delete merged.anyOf;
  return merged;
}

/**
 * An answer's schema, opened: a union's members that are told apart
 * made components, then every schema it holds, then itself. An object
 * takes members it does not name; an enum, any value of its type, or
 * anything where its values are of several; a `oneOf`, anything beside
 * its members.
 */
function opened(schema: JsonSchema, place: string, define: Define): JsonSchema {
  const inner = withChildren(told(schema, place, define), place, (child, at) =>
    opened(child, at, define),
  );
  if (inner.additionalProperties === false) {
    delete inner.additionalProperties;
  }
  if (inner.enum !== undefined) {
    const { type } = inner;
    return { anyOf: [inner, type === undefined ? {} : { type }] };
  }
  if (inner.oneOf !== undefined) {
    return { anyOf: [inner, {}] };
  }
  if (inner.anyOf !== undefined) {
    return nullInType(inner, inner.anyOf);
  }
  return inner;
}

/**
 * `schema` as the component `name`, opened, and the components its own
 * unions name from it.
 */
function component(name: string, schema: z.ZodType, define: Define): Reference {
  return define(name, opened(answerSchema(schema), name, define));
}

/**
 * A row's 200: its answer as a component; or, for a token's row, each
 * scope's answer as a component and the 200 as whichever its `scope`
 * names. A scope's schema that does not say that scope is refused: the
 * document would tell two answers apart by a member one of them lacks.
 */
function answerOf(row: DocumentedRow, define: Define): unknown {
  const name = pascal(row.id);
  switch (row.scheme) {
    case "none": {
      return component(name, row.response, define);
    }
    case "apiToken": {
      const members = apiTokenScopes.map((scope) => {
        const schema = answerSchema(row.response[scope]);
        const said = schema.properties?.scope;
        if (typeof said !== "object" || said.const !== scope) {
          throw new TypeError(
            `${row.id}: its ${scope} answer does not say its scope`,
          );
        }
        return schema;
      });
      return opened(
        { oneOf: members, discriminator: { propertyName: "scope" } },
        name,
        define,
      );
    }
  }
}

/**
 * A row's responses: its 200, and one problem response per status its
 * frame can answer, described by that status's codes.
 */
function responsesOf(
  row: DocumentedRow,
  hasPathParameters: boolean,
  define: Define,
): Readonly<Record<string, unknown>> {
  const codes: readonly ApiProblemCode[] = [
    ...frameProblems(row.scheme),
    ...(hasPathParameters ? (["NOT_FOUND"] as const) : []),
  ];
  const byStatus = Map.groupBy(codes, (code) => API_PROBLEMS[code].status);
  return {
    "200": {
      description: "OK",
      content: { "application/json": { schema: answerOf(row, define) } },
    },
    ...Object.fromEntries(
      [...byStatus].map(([status, ofStatus]) => [
        status,
        {
          description: ofStatus.join(", "),
          content: {
            "application/problem+json": {
              schema: { $ref: "#/components/schemas/Problem" },
            },
          },
        },
      ]),
    ),
  };
}

function operationOf(row: DocumentedRow, define: Define): unknown {
  const named = parametersOf(row, "path");
  return {
    operationId: row.id,
    parameters: [...named, ...parametersOf(row, "query")],
    security: securityOf(row.scheme),
    responses: responsesOf(row, named.length > 0, define),
  };
}

/**
 * The document for `rows`, in their order. Two components with one name
 * are refused, never the second written over the first.
 */
export function openApiDocument(rows: readonly DocumentedRow[]): unknown {
  const schemas = new Map<string, JsonSchema>();
  const define: Define = (name, schema) => {
    if (schemas.has(name)) {
      throw new Error(`two components are named ${name}`);
    }
    schemas.set(name, schema);
    return { $ref: `#/components/schemas/${name}` };
  };
  component("Problem", apiProblemSchema, define);
  const paths = Object.fromEntries(
    rows.map((row) => [
      row.path.replaceAll(/:(\w+)/gu, "{$1}"),
      { get: operationOf(row, define) },
    ]),
  );
  return {
    openapi: "3.1.0",
    info: { title: "dialed.run API", version: String(API_VERSION) },
    servers: [{ url: API_ORIGIN }],
    paths,
    components: {
      schemas: Object.fromEntries(schemas),
      securitySchemes: { apiToken: { type: "http", scheme: "bearer" } },
    },
  };
}
