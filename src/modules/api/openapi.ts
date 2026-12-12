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
 * A row's 200: its answer as a component; or, for a token's row, each
 * scope's answer as a component and the 200 as whichever its `scope`
 * names. A scope's schema that does not say that scope is refused: the
 * document would tell two answers apart by a member one of them lacks.
 */
function answerOf(row: DocumentedRow, define: Define): unknown {
  const name = pascal(row.id);
  switch (row.scheme) {
    case "none": {
      return define(name, bare(z.toJSONSchema(row.response)));
    }
    case "apiToken": {
      const members = apiTokenScopes.map((scope) => {
        const schema = bare(z.toJSONSchema(row.response[scope]));
        const said = schema.properties?.scope;
        if (typeof said !== "object" || said.const !== scope) {
          throw new TypeError(
            `${row.id}: its ${scope} answer does not say its scope`,
          );
        }
        return [scope, define(`${name}${pascal(scope)}`, schema).$ref] as const;
      });
      return {
        oneOf: members.map(([, $ref]) => ({ $ref })),
        discriminator: {
          propertyName: "scope",
          mapping: Object.fromEntries(members),
        },
      };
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
  define("Problem", bare(z.toJSONSchema(apiProblemSchema)));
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
