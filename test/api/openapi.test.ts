import { describe, expect, it } from "vitest";
import { z } from "zod";

import { ulidSchema } from "../../src/lib/ids";
import { apiMetaSchema } from "../../src/lib/contracts/api-v1/meta";
import {
  apiProblemCodes,
  apiProblemSchema,
} from "../../src/lib/contracts/api-v1/problems";
import {
  apiSchemaNames,
  type ApiSchemaNames,
} from "../../src/lib/contracts/api-v1/reads";
import {
  openApiDocument,
  type DocumentedRow,
} from "../../src/modules/api/openapi";

import { documentOf } from "./openapi-document";

/**
 * The `/v1` contract's assembler (design 371): rows in, an OpenAPI 3.1
 * document out. The rows here are made for the test, shaped as the
 * table's are; `openapi-drift.test.ts` holds the table's own document.
 */

const PROBLEM = {
  "application/problem+json": {
    schema: { $ref: "#/components/schemas/Problem" },
  },
};

const meta: DocumentedRow = {
  id: "meta",
  path: "/v1/meta",
  scheme: "none",
  problems: [],
  params: z.strictObject({}),
  query: z.strictObject({}),
  response: apiMetaSchema,
};

/**
A page as a token's row answers it: its rows, and the scope it was read at.
*/
function pageOf<Scope extends string>(scope: Scope) {
  const row = z.strictObject({ id: z.string().max(26) });
  return z.strictObject({
    data: z.array(row).max(200),
    scope: z.literal(scope),
  });
}

function scoped() {
  return {
    everything: pageOf("everything"),
    shared_and_public: pageOf("shared_and_public"),
  };
}

/**
A token's list: a cursor zod cannot write the output of, and a limit it can.
*/
const pieces: DocumentedRow = {
  id: "pieces",
  path: "/v1/pieces",
  scheme: "apiToken",
  problems: [],
  params: z.strictObject({}),
  query: z.strictObject({
    cursor: z
      .string()
      .max(36)
      .transform((cursor) => cursor.length)
      .optional(),
    limit: z
      .string()
      .max(3)
      .regex(/^\d+$/u)
      .transform(Number)
      .pipe(z.number().int().min(1).max(200))
      .optional(),
    sort: z.enum(["newest", "oldest"]),
  }),
  response: scoped(),
};

/**
A token's row whose path names two things.
*/
const pieceRuns: DocumentedRow = {
  id: "pieceRuns",
  path: "/v1/pieces/:pieceId/runs/:runId",
  scheme: "apiToken",
  problems: ["NOT_FOUND"],
  params: z.strictObject({
    pieceId: z.string().min(26).max(26),
    // A path's parameter is there whenever the path matched, whatever
    // its schema says.
    runId: z.string().max(26).optional(),
  }),
  query: z.strictObject({}),
  response: scoped(),
};

describe("the document's frame", () => {
  it("is OpenAPI 3.1, the API's version, served from the API's origin", () => {
    const document = documentOf([meta]);

    expect(document.openapi).toBe("3.1.0");
    expect(document.info).toStrictEqual({
      title: "dialed.run API",
      version: "1",
    });
    expect(document.servers).toStrictEqual([{ url: "https://api.dialed.run" }]);
  });

  it("names the token and a session's bearer as HTTP bearer schemes", () => {
    expect(documentOf([meta]).components.securitySchemes).toStrictEqual({
      apiToken: { type: "http", scheme: "bearer" },
      session: {
        type: "http",
        scheme: "bearer",
        description: "The bearer sign-in answers in `set-auth-token`.",
      },
    });
  });

  it("holds Problem as the problem contract's own schema, opened, without a dialect", () => {
    const { $schema, properties, required } = z.toJSONSchema(apiProblemSchema);

    expect($schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(documentOf([]).components.schemas).toStrictEqual({
      Problem: {
        type: "object",
        properties: {
          ...properties,
          // A code a later deploy adds is still a problem a client reads.
          code: {
            anyOf: [
              { type: "string", enum: [...apiProblemCodes] },
              { type: "string" },
            ],
          },
          issues: {
            type: "array",
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                path: {
                  type: "array",
                  maxItems: 32,
                  items: { type: "string", maxLength: 200 },
                },
                code: { type: "string", maxLength: 200 },
              },
              required: ["path", "code"],
            },
          },
        },
        required,
      },
    });
  });

  it("writes the same bytes on a second assembly", () => {
    const rows = [meta, pieces, pieceRuns];

    expect(JSON.stringify(openApiDocument(rows))).toBe(
      JSON.stringify(openApiDocument(rows)),
    );
  });

  it("keeps the rows' order", () => {
    expect(Object.keys(documentOf([pieces, meta]).paths)).toStrictEqual([
      "/v1/pieces",
      "/v1/meta",
    ]);
  });
});

describe("a row with no token", () => {
  it("is one GET that asks for nothing and answers its schema or a problem", () => {
    const document = documentOf([meta]);

    expect(document.paths).toStrictEqual({
      "/v1/meta": {
        get: {
          operationId: "meta",
          parameters: [],
          security: [],
          responses: {
            "200": {
              description: "OK",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/Meta" },
                },
              },
            },
            "400": { description: "INVALID_REQUEST", content: PROBLEM },
            "500": { description: "INTERNAL", content: PROBLEM },
          },
        },
      },
    });
    expect(document.components.schemas.Meta).toStrictEqual({
      type: "object",
      properties: {
        apiVersion: { type: "number", const: 1 },
        minimumAppVersion: {
          type: "string",
          maxLength: 20,
          pattern: String.raw`^\d+\.\d+\.\d+$`,
        },
      },
      required: ["apiVersion"],
    });
  });
});

describe("a row's parameters", () => {
  it("writes each of a path's the OpenAPI way, required whatever its schema says", () => {
    const document = documentOf([pieceRuns]);

    expect(Object.keys(document.paths)).toStrictEqual([
      "/v1/pieces/{pieceId}/runs/{runId}",
    ]);
    expect(
      document.paths["/v1/pieces/{pieceId}/runs/{runId}"]?.get?.parameters,
    ).toStrictEqual([
      {
        name: "pieceId",
        in: "path",
        required: true,
        schema: { type: "string", minLength: 26, maxLength: 26 },
      },
      {
        name: "runId",
        in: "path",
        required: true,
        schema: { type: "string", maxLength: 26 },
      },
      {
        name: "If-None-Match",
        in: "header",
        required: false,
        schema: { type: "string" },
      },
    ]);
  });

  it("writes a query's from the side a caller means, required as its schema says", () => {
    expect(
      documentOf([pieces]).paths["/v1/pieces"]?.get?.parameters,
    ).toStrictEqual([
      // zod cannot write what the decode answers: what a caller sends.
      {
        name: "cursor",
        in: "query",
        required: false,
        schema: { type: "string", maxLength: 36 },
      },
      // A digit string piped to a number: the number.
      {
        name: "limit",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 200 },
      },
      {
        name: "sort",
        in: "query",
        required: true,
        schema: { type: "string", enum: ["newest", "oldest"] },
      },
      // A token's answer is tagged: the tag a caller kept, sent back.
      {
        name: "If-None-Match",
        in: "header",
        required: false,
        schema: { type: "string" },
      },
    ]);
  });

  it("writes a member its read side cannot write from the side a caller sends", () => {
    const dated: DocumentedRow = {
      ...meta,
      query: z.strictObject({
        since: z
          .string()
          .max(10)
          .transform((since) => new Date(since)),
      }),
    };

    expect(
      documentOf([dated]).paths["/v1/meta"]?.get?.parameters,
    ).toStrictEqual([
      {
        name: "since",
        in: "query",
        required: true,
        schema: { type: "string", maxLength: 10 },
      },
    ]);
  });

  it("writes a string read as another string from the side a caller sends", () => {
    const decoded: DocumentedRow = {
      ...meta,
      query: z.strictObject({
        cursor: z
          .string()
          .length(8)
          .regex(/^[a-z]+$/u)
          .transform((cursor) => cursor.toUpperCase())
          .pipe(
            z
              .string()
              .length(8)
              .regex(/^[A-Z]+$/u),
          ),
        flag: z
          .string()
          .max(5)
          .transform((flag) => flag === "true")
          .pipe(z.boolean()),
      }),
    };

    expect(
      documentOf([decoded]).paths["/v1/meta"]?.get?.parameters,
    ).toStrictEqual([
      {
        name: "cursor",
        in: "query",
        required: true,
        schema: {
          type: "string",
          minLength: 8,
          maxLength: 8,
          pattern: "^[a-z]+$",
        },
      },
      // Read as a boolean: what a caller means.
      {
        name: "flag",
        in: "query",
        required: true,
        schema: { type: "boolean" },
      },
    ]);
  });

  it.each([
    ["path", { ...meta, params: z.string() }],
    ["query", { ...meta, query: z.array(z.string()) }],
  ] as const)("refuses a %s schema that is not an object", (place, row) => {
    expect(() => openApiDocument([row])).toThrow(
      new TypeError(`meta: its ${place} schema is not an object`),
    );
  });
});

describe("a token's row", () => {
  it("asks for the token and answers each status its frame can, by code", () => {
    const { security, responses } =
      documentOf([pieces]).paths["/v1/pieces"]?.get ?? {};

    expect(security).toStrictEqual([{ apiToken: [] }]);
    expect(
      Object.entries(responses ?? {}).map(([status, { description }]) => [
        status,
        description,
      ]),
    ).toStrictEqual([
      ["200", "OK"],
      ["304", "Not Modified: If-None-Match names this answer"],
      ["400", "INVALID_REQUEST"],
      ["401", "INVALID_TOKEN, TOKEN_REVOKED, TOKEN_EXPIRED"],
      ["403", "ACCOUNT_UNAVAILABLE"],
      ["429", "RATE_LIMITED"],
      ["500", "INTERNAL"],
    ]);
    expect(responses?.["401"]?.content).toStrictEqual(PROBLEM);
    expect(responses?.["429"]?.headers).toStrictEqual({
      "Retry-After": {
        description: "How many seconds to wait before trying again.",
        required: true,
        schema: { type: "integer", minimum: 1 },
      },
    });
    expect(responses?.["401"]).not.toHaveProperty("headers");
  });

  it("tags its 200, and answers a 304 with the tag and no body", () => {
    const { responses } = documentOf([pieces]).paths["/v1/pieces"]?.get ?? {};
    const etag = {
      ETag: {
        description: "The answer's tag, to send back in If-None-Match.",
        schema: { type: "string" },
      },
    };

    expect(responses?.["200"]?.headers).toStrictEqual(etag);
    expect(responses?.["304"]).toStrictEqual({
      description: "Not Modified: If-None-Match names this answer",
      headers: etag,
    });
  });

  it("answers the codes it names as its own, beside its frame's, each once", () => {
    const named: DocumentedRow = {
      ...pieces,
      id: "named",
      path: "/v1/named",
      problems: ["NOT_FOUND", "UPSTREAM_UNAVAILABLE", "RATE_LIMITED"],
    };
    const document = documentOf([pieces, named]);
    const { responses } = document.paths["/v1/named"]?.get ?? {};

    expect(document.paths["/v1/pieces"]?.get?.responses).not.toHaveProperty(
      "404",
    );
    expect(responses?.["404"]).toStrictEqual({
      description: "NOT_FOUND",
      content: PROBLEM,
    });
    expect(responses?.["429"]?.description).toBe("RATE_LIMITED");
    const daily: DocumentedRow = {
      ...pieces,
      id: "daily",
      path: "/v1/daily",
      scheme: "none",
      response: z.string(),
      problems: ["DAILY_LIMIT"],
    };
    expect(
      documentOf([daily]).paths["/v1/daily"]?.get?.responses["429"],
    ).toMatchObject({
      description: "DAILY_LIMIT",
      headers: { "Retry-After": { required: true } },
    });
    expect(responses?.["503"]).toStrictEqual({
      description: "UPSTREAM_UNAVAILABLE",
      content: PROBLEM,
    });
  });

  it("answers NOT_FOUND where its path names a thing, though the row says none", () => {
    const poll: DocumentedRow = {
      ...pieces,
      id: "poll",
      path: "/v1/polls/:pollId",
      params: z.strictObject({ pollId: z.string().max(26) }),
    };
    const { responses } =
      documentOf([poll]).paths["/v1/polls/{pollId}"]?.get ?? {};

    expect(responses?.["404"]).toStrictEqual({
      description: "NOT_FOUND",
      content: PROBLEM,
    });
  });

  it("answers one component per scope, told apart by the scope each says, or a later scope's", () => {
    const document = documentOf([pieceRuns]);

    expect(
      document.paths["/v1/pieces/{pieceId}/runs/{runId}"]?.get?.responses["200"]
        ?.content,
    ).toStrictEqual({
      "application/json": {
        schema: {
          anyOf: [
            {
              oneOf: [
                { $ref: "#/components/schemas/PieceRunsEverything" },
                { $ref: "#/components/schemas/PieceRunsSharedAndPublic" },
              ],
              discriminator: {
                propertyName: "scope",
                mapping: {
                  everything: "#/components/schemas/PieceRunsEverything",
                  shared_and_public:
                    "#/components/schemas/PieceRunsSharedAndPublic",
                },
              },
            },
            {},
          ],
        },
      },
    });
    expect(Object.keys(document.components.schemas)).toStrictEqual([
      "Problem",
      "PieceRunsEverything",
      "PieceRunsSharedAndPublic",
    ]);
    expect(document.components.schemas.PieceRunsSharedAndPublic).toStrictEqual({
      type: "object",
      properties: {
        data: {
          type: "array",
          maxItems: 200,
          items: {
            type: "object",
            properties: { id: { type: "string", maxLength: 26 } },
            required: ["id"],
          },
        },
        scope: { type: "string", const: "shared_and_public" },
      },
      required: ["data", "scope"],
    });
  });

  it.each([
    ["another scope's", pageOf("everything")],
    ["no scope's", z.strictObject({ data: z.string() })],
    ["no object's", z.string()],
  ])("refuses a scope whose answer says %s", (_, answer) => {
    const row: DocumentedRow = {
      ...pieces,
      response: { ...scoped(), shared_and_public: answer },
    };

    expect(() => openApiDocument([row])).toThrow(
      new TypeError(
        "pieces: its shared_and_public answer does not say its scope",
      ),
    );
  });
});

/**
A record two rows' answers hold, named in `names`.
*/
function holdingOne(names: ApiSchemaNames) {
  const record = z.strictObject({ id: z.string().max(26) });
  names.add(record, { id: "Record" });
  const answer = z.strictObject({ data: z.array(record), one: record });
  return ["first", "second"].map((id): DocumentedRow => ({
    id,
    path: `/v1/${id}`,
    scheme: "none",
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({}),
    response: answer,
  }));
}

describe("a schema the table names", () => {
  it("is one component, opened, that each answer holding it references", () => {
    const names = apiSchemaNames();
    const { schemas } = documentOf(holdingOne(names), names).components;
    const reference = { $ref: "#/components/schemas/Record" };

    expect(Object.keys(schemas)).toStrictEqual([
      "Problem",
      "Record",
      "First",
      "Second",
    ]);
    expect(schemas.Record).toStrictEqual({
      type: "object",
      properties: { id: { type: "string", maxLength: 26 } },
      required: ["id"],
    });
    expect(schemas.First).toStrictEqual(schemas.Second);
    expect(schemas.First).toStrictEqual({
      type: "object",
      properties: { data: { type: "array", items: reference }, one: reference },
      required: ["data", "one"],
    });
  });

  it("is written whole where the document is given no names", () => {
    const { schemas } = documentOf(holdingOne(apiSchemaNames())).components;

    expect(Object.keys(schemas)).toStrictEqual(["Problem", "First", "Second"]);
  });

  it("refuses a name a row's answer is already given", () => {
    const names = apiSchemaNames();
    names.add(apiMetaSchema, { id: "Meta" });

    expect(() =>
      openApiDocument([{ ...meta, id: "info", path: "/v1/info" }, meta], names),
    ).toThrow(new Error("two components are named Meta"));
  });
});

describe("the components", () => {
  it("refuses two with one name", () => {
    expect(() => openApiDocument([{ ...meta, id: "problem" }])).toThrow(
      new Error("two components are named Problem"),
    );
    expect(() =>
      openApiDocument([meta, { ...meta, path: "/v1/meta-again" }]),
    ).toThrow(new Error("two components are named Meta"));
  });
});

/**
A session's row, behind `gate`.
*/
type SessionRow = Extract<DocumentedRow, { scheme: "session" }>;

function sessionRow(gate: SessionRow["gate"]): SessionRow {
  return {
    id: "mine",
    path: "/v1/mine",
    scheme: "session",
    gate,
    problems: [],
    params: z.strictObject({}),
    query: z.strictObject({}),
    response: z.strictObject({ id: z.string().max(26) }),
  };
}

/**
The statuses a row's responses hold, each with its description.
*/
function statusesOf(row: DocumentedRow) {
  const [operation] = Object.values(documentOf([row]).paths).flatMap(
    (methods) => Object.values(methods),
  );
  return Object.entries(operation?.responses ?? {}).map(
    ([status, { description }]) => [status, description],
  );
}

describe("a session's row", () => {
  it("asks for a session's bearer, and answers its 200 untagged", () => {
    const operation = documentOf([sessionRow("requireUserId")]).paths[
      "/v1/mine"
    ]?.get;

    expect(operation?.security).toStrictEqual([{ session: [] }]);
    expect(operation?.parameters).toStrictEqual([]);
    expect(operation?.responses["200"]).toStrictEqual({
      description: "OK",
      content: {
        "application/json": { schema: { $ref: "#/components/schemas/Mine" } },
      },
    });
  });

  it("answers what its gate can refuse, by status", () => {
    expect(statusesOf(sessionRow("requireUserId"))).toStrictEqual([
      ["200", "OK"],
      ["400", "INVALID_REQUEST"],
      ["401", "AUTH_REQUIRED"],
      ["403", "ACCOUNT_LEAVING, TERMS_NOT_ACCEPTED"],
      ["500", "INTERNAL"],
    ]);
    expect(statusesOf(sessionRow("requireUserIdWhileLeaving"))).toStrictEqual([
      ["200", "OK"],
      ["400", "INVALID_REQUEST"],
      ["401", "AUTH_REQUIRED"],
      ["500", "INTERNAL"],
    ]);
  });
});

describe("a row that takes a body", () => {
  const signIn: DocumentedRow = {
    ...meta,
    id: "sign-in",
    method: "POST",
    path: "/v1/sign-in",
    body: z.strictObject({
      email: z.string().max(254),
      remember: z.boolean().default(false),
    }),
    answersBearer: true,
  };

  it("is written under its method, its body closed and as a caller sends it", () => {
    const { paths } = documentOf([signIn]);

    expect(Object.keys(paths["/v1/sign-in"] ?? {})).toStrictEqual(["post"]);
    expect(paths["/v1/sign-in"]?.post?.responses["200"]?.content).toStrictEqual(
      {
        "application/json": { schema: { $ref: "#/components/schemas/SignIn" } },
      },
    );
    expect(paths["/v1/sign-in"]?.post?.requestBody).toStrictEqual({
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              email: { type: "string", maxLength: 254 },
              remember: { type: "boolean", default: false },
            },
            required: ["email"],
            additionalProperties: false,
          },
        },
      },
    });
  });

  it("answers a body past the ceiling, and a row without one does not", () => {
    expect(statusesOf(signIn)).toContainEqual(["413", "PAYLOAD_TOO_LARGE"]);
    expect(statusesOf(meta).map(([status]) => status)).not.toContain("413");
  });

  it("says the bearer it answers in its 200's header", () => {
    const { responses } = documentOf([signIn]).paths["/v1/sign-in"]?.post ?? {};

    expect(responses?.["200"]?.headers).toStrictEqual({
      "set-auth-token": {
        description:
          "The session's bearer, sent back as `Authorization: Bearer` on a session's rows.",
        required: true,
        schema: { type: "string" },
      },
    });
  });

  it("takes no body in a row that names none", () => {
    expect(documentOf([meta]).paths["/v1/meta"]?.get).not.toHaveProperty(
      "requestBody",
    );
  });
});

describe("a row that creates", () => {
  it("takes its key in a header, and answers 201 with where it is", () => {
    const creating: DocumentedRow = {
      ...sessionRow("requireUserId"),
      id: "add",
      method: "POST",
      path: "/v1/things",
      body: z.strictObject({ name: z.string().max(10) }),
      repeats: "header-key",
    };
    const operation = documentOf([creating]).paths["/v1/things"]?.post;

    expect(operation?.parameters).toStrictEqual([
      {
        name: "Idempotency-Key",
        in: "header",
        required: true,
        schema: z.toJSONSchema(z.string().max(0).or(ulidSchema)).anyOf?.[1],
      },
    ]);
    expect(operation?.responses).not.toHaveProperty("200");
    expect(operation?.responses["201"]).toMatchObject({
      description: "Created",
      headers: {
        Location: {
          description: "The path of what was created.",
          required: true,
          schema: { type: "string" },
        },
      },
    });
    const other = documentOf([{ ...creating, repeats: "natural-key" }]);
    expect(other.paths["/v1/things"]?.post?.parameters).toStrictEqual([]);
    expect(other.paths["/v1/things"]?.post?.responses).toHaveProperty("200");
  });
});

describe("a row that answers bytes", () => {
  const photo: DocumentedRow = {
    ...sessionRow("requireUserId"),
    id: "photo",
    path: "/v1/photo",
    response: z
      .string()
      .max(10)
      .meta({ format: "binary", contentMediaType: "image/webp" }),
  };

  it("answers them as their media type, inline, tagged, with a 304", () => {
    const { paths, components } = documentOf([photo]);
    const operation = paths["/v1/photo"]?.get;

    expect(operation?.responses["200"]).toStrictEqual({
      description: "OK",
      headers: {
        ETag: {
          description: "The answer's tag, to send back in If-None-Match.",
          schema: { type: "string" },
        },
      },
      content: {
        "image/webp": {
          schema: {
            type: "string",
            maxLength: 10,
            format: "binary",
            contentMediaType: "image/webp",
          },
        },
      },
    });
    expect(operation?.responses).toHaveProperty("304");
    expect(operation?.parameters).toContainEqual({
      name: "If-None-Match",
      in: "header",
      required: false,
      schema: { type: "string" },
    });
    expect(Object.keys(components.schemas)).toStrictEqual(["Problem"]);
  });
});

describe("a path", () => {
  it("holds a row for each method, in the rows' order", () => {
    const posted: DocumentedRow = { ...meta, id: "post", method: "POST" };
    const { paths } = documentOf([meta, posted]);

    expect(Object.keys(paths)).toStrictEqual(["/v1/meta"]);
    expect(Object.keys(paths["/v1/meta"] ?? {})).toStrictEqual(["get", "post"]);
    expect(paths["/v1/meta"]?.post?.operationId).toBe("post");
  });

  it("refuses two rows of one method", () => {
    expect(() =>
      openApiDocument([meta, { ...meta, id: "again", method: "GET" }]),
    ).toThrow(new Error("two rows answer get /v1/meta"));
  });
});
