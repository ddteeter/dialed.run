import { describe, expect, it } from "vitest";
import { z } from "zod";

import { apiMetaSchema } from "../../src/lib/contracts/api-v1/meta";
import {
  apiProblemCodes,
  apiProblemSchema,
} from "../../src/lib/contracts/api-v1/problems";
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

  it("names the token as an HTTP bearer scheme", () => {
    expect(documentOf([meta]).components.securitySchemes).toStrictEqual({
      apiToken: { type: "http", scheme: "bearer" },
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
            items: {
              type: "object",
              properties: {
                path: { type: "array", items: { type: "string" } },
                code: { type: "string" },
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
      properties: { apiVersion: { type: "number", const: 1 } },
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
      document.paths["/v1/pieces/{pieceId}/runs/{runId}"]?.get.parameters,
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
    ]);
  });

  it("writes a query's from the side a caller means, required as its schema says", () => {
    expect(
      documentOf([pieces]).paths["/v1/pieces"]?.get.parameters,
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
      ["400", "INVALID_REQUEST"],
      ["401", "INVALID_TOKEN, TOKEN_REVOKED, TOKEN_EXPIRED"],
      ["403", "ACCOUNT_UNAVAILABLE"],
      ["429", "RATE_LIMITED"],
      ["500", "INTERNAL"],
    ]);
    expect(responses?.["401"]?.content).toStrictEqual(PROBLEM);
  });

  it("answers not found only where its path names a thing", () => {
    const document = documentOf([pieces, pieceRuns]);

    expect(document.paths["/v1/pieces"]?.get.responses).not.toHaveProperty(
      "404",
    );
    expect(
      document.paths["/v1/pieces/{pieceId}/runs/{runId}"]?.get.responses["404"],
    ).toStrictEqual({ description: "NOT_FOUND", content: PROBLEM });
  });

  it("answers one component per scope, told apart by the scope each says, or a later scope's", () => {
    const document = documentOf([pieceRuns]);

    expect(
      document.paths["/v1/pieces/{pieceId}/runs/{runId}"]?.get.responses["200"]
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
 * The codes no operation documents, each with why. A code added to the
 * contract fails the test below until it is placed: under a scheme in
 * `openapi.ts`, or here.
 */
const NOT_AN_OPERATIONS_ANSWER = {
  METHOD_NOT_ALLOWED: "asked before any row is matched, so no row answers it",
  UPSTREAM_UNAVAILABLE:
    "one row's own, which waits for a row that names it (design 371)",
  // The app's session rows (design 370) are not documented yet: each
  // leaves this list when the assembler writes the rows that answer it.
  AUTH_REQUIRED: "a session gate's refusal; no session row is documented",
  TERMS_NOT_ACCEPTED: "a session gate's refusal; no session row is documented",
  EMAIL_UNCONFIRMED: "a session gate's refusal; no session row is documented",
  ACCOUNT_LEAVING: "a session gate's refusal; no session row is documented",
  FORBIDDEN: "a session gate's refusal; no session row is documented",
  CREDENTIALS_REFUSED: "sign-in's own, and sign-in is not documented",
  PAYLOAD_TOO_LARGE: "a body's, and no row with a body is documented",
};

describe("the problem codes", () => {
  it("are each documented by a scheme's rows, or listed as no operation's", () => {
    const document = documentOf([
      meta,
      { ...pieceRuns, path: "/v1/things/:pieceId/:runId" },
    ]);
    const documented = Object.values(document.paths).flatMap(({ get }) =>
      Object.entries(get.responses)
        .filter(([status]) => status !== "200")
        .flatMap(([, { description }]) => description.split(", ")),
    );

    const unanswered = Object.keys(NOT_AN_OPERATIONS_ANSWER);

    expect(
      documented.filter((code) => unanswered.includes(code)),
    ).toStrictEqual([]);
    expect(new Set([...documented, ...unanswered])).toStrictEqual(
      new Set(apiProblemCodes),
    );
  });
});
