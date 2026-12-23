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
 *   `operationId`, under its method. A row's body is written from its
 *   schema's input side, closed, as JSON.
 * - A parameter is written from its schema's input side, what a caller
 *   sends, unless zod reads that text as a number or a boolean: then from
 *   its output side, where zod can represent it (a digit string piped to
 *   a number is an integer with its bounds: what a caller means). A
 *   string read as another string (a cursor, decoded to an id) is the
 *   text a caller sends.
 * - A row's answer is a component named for the row. A token's row
 *   answers one schema per scope, each a component, told apart by the
 *   `scope` member each must carry.
 * - A schema the table names (`apiSchemaNames()`, design 346) is a
 *   component of that name, written once and referenced wherever an
 *   answer holds it.
 * - A row documents the problems its scheme's frame can answer (for a
 *   session's row, those its gate can: `sessionGateRefusals()`), a body's
 *   ceiling when it takes one, NOT_FOUND when its path names a thing (an
 *   id no thing could have matches no row), and those it names as its own
 *   (its `problems`), by status, each a `Problem`. A 429 carries
 *   `Retry-After`.
 * - A token's row, and a row that answers bytes (a stored photo), answer
 *   their 200 with an `ETag`, and a 304 with none of the body to a request
 *   whose `If-None-Match` names it (`./etag`, R2's own). Bytes are of the
 *   media type their schema says (`contentMediaType`), and never a
 *   component.
 * - A row that creates (`repeats: "header-key"`) takes an
 *   `Idempotency-Key` and answers 201 with `Location` in place of 200.
 * - A row that answers a session's bearer says so in its 200's
 *   `set-auth-token` header.
 * - What the API answers is written open, for a client built today to
 *   read an answer a later deploy extends: an object takes members it
 *   does not name, an enum any value of its type, a `oneOf` anything
 *   beside its members. What a caller sends stays closed. A
 *   discriminated union's members are components, told apart by a
 *   `discriminator`; a schema of one type that may be null, an open enum
 *   among them, says `null` beside its type.
 *   Whether a client generator reads these as meant is not proven: none
 *   has run over the document (design 371).
 */
import { z } from "zod";

import { API_ORIGIN } from "../../lib/api-origin";
import {
  apiTokenScopes,
  type ApiTokenScope,
} from "../../lib/contracts/api-tokens";
import { ulidSchema } from "../../lib/ids";
import { API_VERSION } from "../../lib/contracts/api-v1/meta";
import {
  API_PROBLEMS,
  apiProblemSchema,
  type ApiProblemCode,
} from "../../lib/contracts/api-v1/problems";
import {
  apiSchemaNames,
  type ApiSchemaNames,
} from "../../lib/contracts/api-v1/reads";
import {
  sessionGateRefusals,
  type SessionGateName,
} from "../../lib/contracts/api-v1/sessions";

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
  /**
  `GET` when left out.
  */
  readonly method?: "GET" | "POST";
  readonly path: string;
  readonly params: z.ZodType;
  readonly query: z.ZodType;
  /**
  The JSON body the row takes; none when left out.
  */
  readonly body?: z.ZodType | undefined;
  readonly problems: readonly ApiProblemCode[];
  readonly answersBearer?: boolean;
  /**
  `header-key` for a row that creates, which takes a key and answers 201.
  */
  readonly repeats?: string | undefined;
}

/**
 * A row as the document needs it: the table's rows, less their handlers.
 * A token's row answers one schema per scope; any other row, one.
 */
export type DocumentedRow =
  | (Documented & {
      readonly scheme: "none";
      readonly response: z.ZodType;
    })
  | (Documented & {
      readonly scheme: "apiToken";
      readonly response: Readonly<Record<ApiTokenScope, z.ZodType>>;
    })
  | (Documented & {
      readonly scheme: "session";
      readonly gate: SessionGateName;
      readonly response: z.ZodType;
    });

interface Reference {
  readonly $ref: string;
}

/**
Names a component and answers the reference to it.
*/
type Define = (name: string, schema: JsonSchema) => Reference;

/**
 * Where an answer's schemas go: `define` names a component, and `answer`
 * writes a zod schema with what the table names already made components.
 */
interface Into {
  readonly define: Define;
  readonly answer: (schema: z.ZodType) => JsonSchema;
}

interface Parameter {
  readonly name: string;
  readonly in: "path" | "query" | "header";
  readonly required: boolean;
  readonly schema: unknown;
}

/**
 * What a token's row answers a caller that keeps its last answer: the
 * tag a 200 carries, the header that sends it back, and the 304 that
 * answers it when the answer is the same.
 */
const ETAG_HEADERS = {
  ETag: {
    description: "The answer's tag, to send back in If-None-Match.",
    schema: { type: "string" },
  },
};

const IF_NONE_MATCH: Parameter = {
  name: "If-None-Match",
  in: "header",
  required: false,
  schema: { type: "string" },
};

/**
What sign-in answers beside its body: the session's bearer.
*/
const BEARER_HEADERS = {
  "set-auth-token": {
    description:
      "The session's bearer, sent back as `Authorization: Bearer` on a session's rows.",
    required: true,
    schema: { type: "string" },
  },
};

/**
What every 429 says beside its problem (D-252).
*/
const RETRY_AFTER_HEADERS = {
  "Retry-After": {
    description: "How many seconds to wait before trying again.",
    required: true,
    schema: { type: "integer", minimum: 1 },
  },
};

/**
What a row that creates answers beside its body: the path of what it made.
*/
const LOCATION_HEADERS = {
  Location: {
    description: "The path of what was created.",
    required: true,
    schema: { type: "string" },
  },
};

/**
 * The key a row that creates takes: one ULID per press, sent again on
 * every retry of it, so a repeat makes nothing.
 */
function idempotencyKey(): Parameter {
  return {
    name: "Idempotency-Key",
    in: "header",
    required: true,
    schema: bare(z.toJSONSchema(ulidSchema)),
  };
}

/**
Whether a row creates: it takes a key and answers 201.
*/
function isCreating(row: DocumentedRow): boolean {
  return row.repeats === "header-key";
}

const JSON_TYPE = "application/json";

/**
`shared_and_public` → `SharedAndPublic`; `pieceRuns` → `PieceRuns`; `sign-in` → `SignIn`.
*/
function pascal(word: string): string {
  return word
    .split(/[_-]/u)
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
The longest name JSON Schema gives a type (`boolean`, `integer`), with room.
*/
const TYPE_NAME_MAX = 16;

/**
 * A row's path parameters or its query, one parameter per member of its
 * strict object. A path's are always required; a query's when its schema
 * says so.
 */
function parametersOf(
  row: Documented,
  place: "path" | "query",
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
  return Object.entries(sides.sent).map(([name, sentSide]) => {
    const readSide = sides.read[name];
    const readType = z
      .object({ type: z.string().max(TYPE_NAME_MAX) })
      .safeParse(readSide).data?.type;
    return {
      name,
      in: place,
      required: place === "path" || required.has(name),
      schema:
        readType === "string" || unwritable.has(name) ? sentSide : readSide,
    };
  });
}

/**
 * The problems a scheme's frame can answer for any of its rows, and a
 * session row's gate for it: an exhaustive switch with no default, so a
 * new scheme does not compile until it says. A row's own are its
 * `problems`.
 */
function frameProblems(row: DocumentedRow): readonly ApiProblemCode[] {
  switch (row.scheme) {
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
    case "session": {
      return [
        "INVALID_REQUEST",
        ...sessionGateRefusals()[row.gate],
        "INTERNAL",
      ];
    }
  }
}

/**
What a row's operation asks for: nothing, a personal token, or a session's bearer.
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
    case "session": {
      return [{ session: [] }];
    }
  }
}

/**
 * What a tagged answer adds for a caller that keeps it: the header that
 * sends its tag back, the tag on its 200, and the 304. An untagged
 * answer has none.
 */
function conditionalOf(isTagged: boolean): {
  readonly parameters: readonly Parameter[];
  readonly tagged: Readonly<Record<string, unknown>>;
  readonly notModified: Readonly<Record<string, unknown>>;
} {
  if (!isTagged) {
    return { parameters: [], tagged: {}, notModified: {} };
  }
  return {
    parameters: [IF_NONE_MATCH],
    tagged: ETAG_HEADERS,
    notModified: {
      "304": {
        description: "Not Modified: If-None-Match names this answer",
        headers: ETAG_HEADERS,
      },
    },
  };
}

/**
 * What zod reads of a schema as it writes it: the words its own registry
 * holds (`.describe()`, `.meta()`), and the name the table gave it, which
 * zod writes as a `$ref` to the schema under `$defs`. Handed the table's
 * names alone, zod would drop the words.
 */
class WordsAndNames extends z.core.$ZodRegistry<z.core.GlobalMeta> {
  readonly #names: ApiSchemaNames;

  constructor(names: ApiSchemaNames) {
    super();
    this.#names = names;
  }

  override get(schema: z.core.$ZodType) {
    return { ...z.globalRegistry.get(schema), ...this.#names.get(schema) };
  }
}

/**
 * An answer's schema as zod writes it, and what zod knows that JSON
 * Schema has no word for: the member a discriminated union's options are
 * told apart by, said the OpenAPI way.
 */
function answerSchema(schema: z.ZodType, metadata: WordsAndNames): JsonSchema {
  return bare(
    z.toJSONSchema(schema, {
      metadata,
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
The longest member name a union's `discriminator` is read to hold.
*/
const DISCRIMINATOR_MAX = 64;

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
    .object({ propertyName: z.string().max(DISCRIMINATOR_MAX) })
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
The most values an enum is read to hold, and the most each one is.
*/
const ENUM_MAX = 200;
const VALUE_MAX = 1000;

/**
What `opened` writes for an enum whose values are all text, or all numbers.
*/
function openEnumSchema() {
  const text = z.string().max(VALUE_MAX);
  const value = z.union([text, z.number().lte(VALUE_MAX)]);
  const values = z.array(value).max(ENUM_MAX);
  const type = z.enum(["string", "number"]);
  const members = z.tuple([z.object({ enum: values }), z.object({ type })]);
  return z.object({ anyOf: members });
}

/**
 * An opened enum that may be null: `null` beside the type its other
 * values have, which takes what a third member would. Apple's Swift
 * generator leaves out, and says nothing of it, a member whose `anyOf`
 * holds a bare `null`, so the app would never see the field. `undefined`
 * when `open` is no enum opened to one type.
 */
function nullInEnum(open: JsonSchema | undefined): JsonSchema | undefined {
  const read = openEnumSchema().safeParse(open);
  if (!read.success) return undefined;
  const [{ enum: values }, { type }] = read.data.anyOf;
  return { anyOf: [{ type, enum: values }, { type: [type, "null"] }] };
}

/**
 * A schema that may be null, as OpenAPI 3.1 writes it: `null` beside its
 * one type, or beside an open enum's (`nullInEnum`). Anything else in an
 * `anyOf` keeps it: a union of more, and a `oneOf` that may be null, which
 * has no one type once it is open.
 */
function nullInType(
  schema: JsonSchema,
  members: readonly JsonSchema[],
): JsonSchema {
  const types = members.map((member) => member.type);
  if (types.length !== 2 || types[1] !== "null") return schema;
  const nullable = nullInEnum(members[0]);
  if (nullable !== undefined) return { ...schema, ...nullable };
  if (typeof types[0] !== "string") return schema;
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
  if (inner.$ref !== undefined) {
    inner.$ref = inner.$ref.replace("#/$defs/", "#/components/schemas/");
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
function component(name: string, schema: z.ZodType, into: Into): Reference {
  return into.define(name, opened(into.answer(schema), name, into.define));
}

/**
A row's 200 body: its media type and its schema.
*/
interface Answer {
  readonly mediaType: string;
  readonly schema: unknown;
}

/**
 * A row's 200: its answer as a component, or bytes of the media type
 * their schema says, as zod writes them; or, for a token's row, each
 * scope's answer as a component and the 200 as whichever its `scope`
 * names. A scope's schema that does not say that scope is refused: the
 * document would tell two answers apart by a member one of them lacks.
 */
function answerOf(row: DocumentedRow, into: Into): Answer {
  const name = pascal(row.id);
  switch (row.scheme) {
    case "none":
    case "session": {
      const written = into.answer(row.response);
      const { contentMediaType } = written;
      if (typeof contentMediaType === "string") {
        return { mediaType: contentMediaType, schema: written };
      }
      return {
        mediaType: JSON_TYPE,
        schema: into.define(name, opened(written, name, into.define)),
      };
    }
    case "apiToken": {
      const members = apiTokenScopes.map((scope) => {
        const schema = into.answer(row.response[scope]);
        const said = schema.properties?.scope;
        if (typeof said !== "object" || said.const !== scope) {
          throw new TypeError(
            `${row.id}: its ${scope} answer does not say its scope`,
          );
        }
        return schema;
      });
      return {
        mediaType: JSON_TYPE,
        schema: opened(
          { oneOf: members, discriminator: { propertyName: "scope" } },
          name,
          into.define,
        ),
      };
    }
  }
}

/**
Whether a row's answer carries its tag: a token's, or bytes.
*/
function isTagged(row: DocumentedRow, answer: Answer): boolean {
  return row.scheme === "apiToken" || answer.mediaType !== JSON_TYPE;
}

/**
 * A row's responses: its 200, with the headers it carries, its 304 if
 * its answer is tagged, and one problem response per status its frame,
 * its body, its path or the row itself can answer, described by that status's
 * codes, each once.
 */
function responsesOf(
  row: DocumentedRow,
  answer: Answer,
): Readonly<Record<string, unknown>> {
  const codes = new Set([
    ...frameProblems(row),
    ...(row.body === undefined ? [] : (["PAYLOAD_TOO_LARGE"] as const)),
    ...(row.path.includes(":") ? (["NOT_FOUND"] as const) : []),
    ...row.problems,
  ]);
  const byStatus = Map.groupBy(codes, (code) => API_PROBLEMS[code].status);
  const { tagged, notModified } = conditionalOf(isTagged(row, answer));
  const headers = {
    ...tagged,
    ...(row.answersBearer === true && BEARER_HEADERS),
    ...(isCreating(row) && LOCATION_HEADERS),
  };
  return {
    [isCreating(row) ? "201" : "200"]: {
      description: isCreating(row) ? "Created" : "OK",
      ...(Object.keys(headers).length > 0 && { headers }),
      content: { [answer.mediaType]: { schema: answer.schema } },
    },
    ...notModified,
    ...Object.fromEntries(
      [...byStatus].map(([status, ofStatus]) => [
        status,
        {
          description: ofStatus.join(", "),
          ...(ofStatus.includes("RATE_LIMITED") && {
            headers: RETRY_AFTER_HEADERS,
          }),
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

/**
A row's body as a caller sends it: JSON, its schema's input side, closed.
*/
function requestBodyOf(row: DocumentedRow): Readonly<Record<string, unknown>> {
  if (row.body === undefined) {
    return {};
  }
  const schema = bare(z.toJSONSchema(row.body, { io: "input" }));
  return {
    requestBody: { required: true, content: { [JSON_TYPE]: { schema } } },
  };
}

function operationOf(row: DocumentedRow, into: Into): unknown {
  const answer = answerOf(row, into);
  return {
    operationId: row.id,
    parameters: [
      ...parametersOf(row, "path"),
      ...parametersOf(row, "query"),
      ...conditionalOf(isTagged(row, answer)).parameters,
      ...(isCreating(row) ? [idempotencyKey()] : []),
    ],
    ...requestBodyOf(row),
    security: securityOf(row.scheme),
    responses: responsesOf(row, answer),
  };
}

/**
 * Each path's operations, by method, in the rows' order. Two rows of one
 * path and method are refused, never the second written over the first.
 */
function pathsOf(
  rows: readonly DocumentedRow[],
  into: Into,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  const paths = new Map<string, Map<string, unknown>>();
  for (const row of rows) {
    const path = row.path.replaceAll(/:(\w+)/gu, "{$1}");
    const methods = paths.get(path) ?? new Map<string, unknown>();
    const method = (row.method ?? "GET").toLowerCase();
    if (methods.has(method)) {
      throw new Error(`two rows answer ${method} ${path}`);
    }
    methods.set(method, operationOf(row, into));
    paths.set(path, methods);
  }
  return Object.fromEntries(
    [...paths].map(([path, methods]) => [path, Object.fromEntries(methods)]),
  );
}

/**
 * The document for `rows`, in their order, over the schema names the
 * table's rows were built with. Two components with one name are
 * refused, never the second written over the first; a named schema
 * that two answers hold is one component.
 */
export function openApiDocument(
  rows: readonly DocumentedRow[],
  names: ApiSchemaNames = apiSchemaNames(),
): unknown {
  const schemas = new Map<string, JsonSchema>();
  const define: Define = (name, schema) => {
    if (schemas.has(name)) {
      throw new Error(`two components are named ${name}`);
    }
    schemas.set(name, schema);
    return { $ref: `#/components/schemas/${name}` };
  };
  // The names already written: a registry holds one schema per name, so
  // a second answer that holds one holds the same.
  const written = new Set<string>();
  const metadata = new WordsAndNames(names);
  const answer = (schema: z.ZodType): JsonSchema => {
    const { $defs = {}, ...rest } = answerSchema(schema, metadata);
    for (const [id, named] of Object.entries($defs)) {
      if (written.has(id)) {
        continue;
      }
      written.add(id);
      define(id, opened(named, id, define));
    }
    return rest;
  };
  const into: Into = { define, answer };
  component("Problem", apiProblemSchema, into);
  const paths = pathsOf(rows, into);
  return {
    openapi: "3.1.0",
    info: { title: "dialed.run API", version: String(API_VERSION) },
    servers: [{ url: API_ORIGIN }],
    paths,
    components: {
      schemas: Object.fromEntries(schemas),
      securitySchemes: {
        apiToken: { type: "http", scheme: "bearer" },
        session: {
          type: "http",
          scheme: "bearer",
          description: "The bearer sign-in answers in `set-auth-token`.",
        },
      },
    },
  };
}
