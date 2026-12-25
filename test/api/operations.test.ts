import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { apiMetaSchema } from "../../src/lib/contracts/api-v1/meta";
import { apiSchemaNames } from "../../src/lib/contracts/api-v1/reads";
import { ControlRefusal } from "../../src/lib/control-refusal";
import { newUlid } from "../../src/lib/ids";
import { Created, Refused, WithBearer } from "../../src/modules/api/answers";
import { matchOperation, rawQueryOf } from "../../src/modules/api/match";
import { apiMeta } from "../../src/modules/api/meta";
import { operationRows } from "../../src/modules/api/operation-rows";
import { operations } from "../../src/modules/api/operation-table";
import {
  NOT_FOUND,
  openOperation,
  tokenOperation,
} from "../../src/modules/api/operations";

import { ANY_BODY, ANY_SCOPED, BARE, UNREAD } from "./helpers";

/**
 * The operation table (design 346): each row's path, scheme and query,
 * and how a request's path and query reach a row.
 */
describe("the operation table", () => {
  it("has one row per id, and per method and path", () => {
    const ids = operations().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const paths = operations().map(({ method, path }) => `${method} ${path}`);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("says for every POST what makes its repeat safe, and for no other row", () => {
    expect(
      operationRows().flatMap(({ id, method, repeats }) =>
        method === "POST" || repeats !== undefined ? [[id, repeats]] : [],
      ),
    ).toStrictEqual([
      ["sign-in", "creates-nothing"],
      ["sign-out", "creates-nothing"],
      ["startLinkRead", "natural-key"],
      ["addClosetPiece", "header-key"],
      ["attachKit", "header-key"],
      ["submitVerdict", "natural-key"],
      ["healthRun", "header-key"],
    ]);
  });

  it("takes a token for the reads, a session for the app's rows, and nothing for meta and sign-in", () => {
    expect(
      operationRows().map(({ id, path, scheme }) => [id, path, scheme]),
    ).toStrictEqual([
      ["meta", "/v1/meta", "none"],
      ["pieces", "/v1/pieces", "apiToken"],
      ["piece", "/v1/pieces/:pieceId", "apiToken"],
      ["pieceRuns", "/v1/pieces/:pieceId/runs", "apiToken"],
      ["runs", "/v1/runs", "apiToken"],
      ["bands", "/v1/bands", "apiToken"],
      ["sign-in", "/v1/auth/sign-in/email", "none"],
      ["sign-out", "/v1/auth/sign-out", "session"],
      ["session", "/v1/session", "session"],
      ["account", "/v1/account", "session"],
      ["accountGate", "/v1/account/gate", "session"],
      ["accountOnboarding", "/v1/account/onboarding", "session"],
      ["accountPreferences", "/v1/account/preferences", "session"],
      ["startLinkRead", "/v1/link-reads", "session"],
      ["linkRead", "/v1/link-reads/:readId", "session"],
      ["addClosetPiece", "/v1/closet/pieces", "session"],
      ["closetPieceBands", "/v1/closet/pieces/:pieceId/bands", "session"],
      ["call", "/v1/call", "session"],
      ["closet", "/v1/closet/pieces", "session"],
      ["closetPiece", "/v1/closet/pieces/:pieceId", "session"],
      ["closetPhoto", "/v1/closet/pieces/:pieceId/photos/:size", "session"],
      ["kitOptions", "/v1/runs/:runId/kit-options", "session"],
      ["suggestedKit", "/v1/runs/:runId/suggested-kit", "session"],
      ["runRemovals", "/v1/runs/:runId/removals", "session"],
      ["attachKit", "/v1/kits", "session"],
      ["kit", "/v1/kits/:kitId", "session"],
      ["submitVerdict", "/v1/kits/:kitId/verdict", "session"],
      ["kitSignals", "/v1/kits/:kitId/signals", "session"],
      ["bandRuns", "/v1/band-runs", "session"],
      ["bandVerdicts", "/v1/band-verdicts", "session"],
      ["closetPieceWear", "/v1/closet/pieces/:pieceId/wear", "session"],
      ["accountTotals", "/v1/account/totals", "session"],
      ["feed", "/v1/feed", "session"],
      ["feedPlace", "/v1/feed/place", "session"],
      ["feedConditions", "/v1/feed/conditions", "session"],
      ["savedConditions", "/v1/feed/conditions/saved", "session"],
      ["kitPhoto", "/v1/kits/:kitId/photos/:photoId", "session"],
      ["run", "/v1/runs/:runId", "session"],
      ["healthRun", "/v1/runs/health", "session"],
    ]);
  });

  it("names each row's own problems: not found where its path names a thing, upstream where it reads weather, sign-in's refusals", () => {
    expect(
      operationRows().map(({ id, problems }) => [id, problems]),
    ).toStrictEqual([
      ["meta", []],
      ["pieces", []],
      ["piece", ["NOT_FOUND"]],
      ["pieceRuns", ["NOT_FOUND", "UPSTREAM_UNAVAILABLE"]],
      ["runs", ["UPSTREAM_UNAVAILABLE"]],
      ["bands", []],
      [
        "sign-in",
        ["CREDENTIALS_REFUSED", "RATE_LIMITED", "ACCOUNT_UNAVAILABLE"],
      ],
      ["sign-out", []],
      ["session", []],
      ["account", []],
      ["accountGate", []],
      ["accountOnboarding", []],
      ["accountPreferences", []],
      ["startLinkRead", ["LINK_DENIED", "RATE_LIMITED"]],
      ["linkRead", []],
      ["addClosetPiece", ["CONFLICT", "LINK_DENIED"]],
      ["closetPieceBands", []],
      ["call", []],
      ["closet", []],
      ["closetPiece", ["NOT_FOUND"]],
      ["closetPhoto", ["NOT_FOUND"]],
      ["kitOptions", ["NOT_FOUND"]],
      ["suggestedKit", []],
      ["runRemovals", []],
      ["attachKit", ["NOT_FOUND", "CONFLICT"]],
      ["kit", ["NOT_FOUND"]],
      ["submitVerdict", ["NOT_FOUND", "CONFLICT"]],
      ["kitSignals", []],
      ["bandRuns", []],
      ["bandVerdicts", []],
      ["closetPieceWear", []],
      ["accountTotals", []],
      ["feed", []],
      ["feedPlace", []],
      ["feedConditions", []],
      ["savedConditions", []],
      ["kitPhoto", ["NOT_FOUND"]],
      ["run", ["NOT_FOUND"]],
      ["healthRun", ["CONFLICT", "DAILY_LIMIT"]],
    ]);
    // Those that name a thing and never say it is missing: a poll of no
    // read is a miss, and a run, a kit or a piece not the runner's has
    // nothing of theirs to list or count.
    const answersAnyId = new Set([
      "linkRead",
      "closetPieceBands",
      "suggestedKit",
      "runRemovals",
      "kitSignals",
      "closetPieceWear",
    ]);
    for (const row of operationRows()) {
      expect(row.problems.includes("NOT_FOUND"), row.id).toBe(
        (row.path.includes(":") && !answersAnyId.has(row.id)) ||
          // Its body names the run.
          row.id === "attachKit",
      );
    }
  });

  it("names each scope's piece and run in the registry it is handed, one schema for every answer that holds it", () => {
    const names = apiSchemaNames();
    const answers = new Map(
      operationRows(names).flatMap((row) =>
        row.scheme === "apiToken"
          ? [
              [
                row.id,
                z.toJSONSchema(row.response.everything, { metadata: names }),
              ] as const,
            ]
          : [],
      ),
    );
    expect(answers.get("pieces")?.properties?.data).toMatchObject({
      items: { $ref: "#/$defs/PieceRecordEverything" },
    });
    expect(answers.get("piece")?.properties?.data).toStrictEqual({
      $ref: "#/$defs/PieceRecordEverything",
    });
    for (const id of ["pieceRuns", "runs"]) {
      expect(answers.get(id)?.properties?.data, id).toMatchObject({
        items: { $ref: "#/$defs/RunRecordEverything" },
      });
    }
    expect(answers.get("bands")?.$defs).toBeUndefined();
    // One document over every answer: an id two schemas shared would be
    // refused.
    const rows = operationRows(names);
    const every = z.toJSONSchema(
      z.tuple([
        z.strictObject({}),
        ...rows.flatMap((row) =>
          row.scheme === "apiToken"
            ? [row.response.everything, row.response.shared_and_public]
            : [],
        ),
      ]),
      { metadata: names },
    );
    expect(
      Object.keys(every.$defs ?? {}).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual([
      "PieceRecordEverything",
      "PieceRecordSharedAndPublic",
      "RunRecordEverything",
      "RunRecordSharedAndPublic",
    ]);
  });

  it("is built once, and keeps each row's schemas readable on the row", () => {
    expect(operations()).toBe(operations());
    expect(operationRows()).not.toBe(operationRows());
    for (const row of operationRows()) {
      expect(row.pattern.pathname).toBe(row.path);
      expect(row.params.safeParse({}).success, row.id).toBe(
        !row.path.includes(":"),
      );
      expect(row.query.safeParse({ zzz: "1" }).success, row.id).toBe(false);
      const responses =
        row.scheme === "apiToken"
          ? [row.response.everything, row.response.shared_and_public]
          : [row.response];
      for (const response of responses) {
        expect(response.safeParse({}).success, row.id).toBe(false);
      }
    }
  });

  it("answers meta as its contract says", async () => {
    const meta = operationRows().find(({ id }) => id === "meta");
    const result =
      meta?.scheme === "none"
        ? await meta.handle({
            readBody: UNREAD,
            bodyType: undefined,
            connectingIp: undefined,
            ifNoneMatch: undefined,
            idempotencyKey: undefined,
            params: {},
            query: {},
          })
        : undefined;
    expect(result).toStrictEqual({ answer: "body", body: apiMeta() });
    expect(
      result?.answer === "body" && apiMetaSchema.parse(result.body),
    ).toStrictEqual(apiMeta());
  });

  it("reads a later meta with a member it does not name, but no other version", () => {
    expect(
      apiMetaSchema.parse({ apiVersion: 1, laterMember: "2.0.0" }),
    ).toStrictEqual({ apiVersion: 1 });
    expect(apiMetaSchema.safeParse({ apiVersion: 2 }).success).toBe(false);
  });

  it("refuses a query its row's schema refuses, with each path and code", async () => {
    const row = openOperation({
      id: "row",
      method: "GET",
      path: "/v1/row",
      params: z.strictObject({}),
      query: z.strictObject({ n: z.literal("1") }),
      response: ANY_BODY,
      run: () => "ran",
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: { n: "2", extra: "x" },
      }),
    ).resolves.toStrictEqual({
      answer: "invalid",
      issues: [
        { path: ["n"], code: "invalid_value" },
        { path: [], code: "unrecognized_keys" },
      ],
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: { n: "1" },
      }),
    ).resolves.toStrictEqual({ answer: "body", body: "ran" });
  });

  it("names a path member that is a number as a string", async () => {
    const ones = z.array(z.literal("1"));
    const row = openOperation({
      id: "row",
      method: "GET",
      path: "/v1/row",
      params: z.strictObject({}),
      query: z.strictObject({ n: ones }),
      response: ANY_BODY,
      run: () => "ran",
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: { n: ["1", "2"] },
      }),
    ).resolves.toStrictEqual({
      answer: "invalid",
      issues: [{ path: ["n", "1"], code: "invalid_value" }],
    });
  });

  it("hands run its path's parameters decoded and parsed, and refuses the rest as not found", async () => {
    const run = vi.fn((input: unknown) => input);
    const row = openOperation({
      id: "row",
      method: "GET",
      path: "/v1/row/:a",
      // Takes any value at all, so only the decoding can refuse one.
      params: z.strictObject({ a: z.unknown() }),
      query: z.strictObject({}),
      response: ANY_BODY,
      run,
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: { a: "x%20y%2F" },
        query: {},
      }),
    ).resolves.toStrictEqual({
      answer: "body",
      body: {
        params: { a: "x y/" },
        query: {},
        connectingIp: undefined,
        ifNoneMatch: undefined,
      },
    });
    for (const a of ["%zz", "%E0%A4%A", "%"]) {
      await expect(
        row.handle({
          readBody: UNREAD,
          bodyType: undefined,
          connectingIp: undefined,
          ifNoneMatch: undefined,
          idempotencyKey: undefined,
          params: { a },
          query: {},
        }),
      ).resolves.toStrictEqual({ answer: "not-found" });
    }
    // A broken escape names nothing, even where the row would take the
    // parameter missing: it is not dropped and read as absent.
    const optional = openOperation({
      id: "optional",
      method: "GET",
      path: "/v1/optional/:a?",
      params: z.strictObject({ a: z.string().optional() }),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => "ran",
    });
    await expect(
      optional.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: {},
      }),
    ).resolves.toStrictEqual({ answer: "body", body: "ran" });
    await expect(
      optional.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: { a: "%zz" },
        query: {},
      }),
    ).resolves.toStrictEqual({ answer: "not-found" });
    // A parameter the row does not declare, and one it declares missing.
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: { a: "x", b: "y" },
        query: {},
      }),
    ).resolves.toStrictEqual({ answer: "not-found" });
    const typed = openOperation({
      id: "typed",
      method: "GET",
      path: "/v1/typed/:a",
      params: z.strictObject({ a: z.literal("1") }),
      query: z.strictObject({ n: z.literal("1") }),
      response: ANY_BODY,
      run,
    });
    await expect(
      typed.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: { n: "1" },
      }),
    ).resolves.toStrictEqual({ answer: "not-found" });
    // Parameters are asked before the query.
    await expect(
      typed.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: { a: "2" },
        query: { n: "2" },
      }),
    ).resolves.toStrictEqual({ answer: "not-found" });
    expect(run).toHaveBeenCalledOnce();
  });
});

function holder(scope: "everything" | "shared_and_public") {
  return { holder: { userId: "u", tokenId: "t", scope, lastUsedAt: 1 } };
}

describe("a row's answer", () => {
  it("is parsed through its schema: a member it does not name throws", async () => {
    const row = openOperation({
      id: "row",
      method: "GET",
      path: "/v1/row",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: z.strictObject({ a: z.string().max(3) }),
      run: () => ({ a: "x", b: 1 }),
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: {},
      }),
    ).rejects.toThrow();
  });

  it("is parsed through the holder's scope's schema", async () => {
    const row = tokenOperation({
      id: "row",
      path: "/v1/row",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: {
        everything: z.strictObject({ title: z.string().max(9) }),
        shared_and_public: z.strictObject({}),
      },
      run: () => ({ title: "Long run" }),
    });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: {},
        ...holder("everything"),
      }),
    ).resolves.toStrictEqual({ answer: "body", body: { title: "Long run" } });
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: {},
        ...holder("shared_and_public"),
      }),
    ).rejects.toThrow();
  });

  it("is not found, unparsed, when run says so", async () => {
    const row = tokenOperation({
      id: "row",
      path: "/v1/row",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: {
        everything: z.strictObject({}),
        shared_and_public: z.strictObject({}),
      },
      run: () => NOT_FOUND,
    });
    expect(row.problems).toStrictEqual(["NOT_FOUND"]);
    await expect(
      row.handle({
        readBody: UNREAD,
        bodyType: undefined,
        connectingIp: undefined,
        ifNoneMatch: undefined,
        idempotencyKey: undefined,
        params: {},
        query: {},
        ...holder("everything"),
      }),
    ).resolves.toStrictEqual({ answer: "not-found" });
  });

  it("throws for a not-found its row does not name, whatever its scheme", async () => {
    const spec = {
      id: "quiet",
      path: "/v1/quiet",
      params: z.strictObject({}),
      query: z.strictObject({}),
      run: () => NOT_FOUND,
    };
    const input = { ...BARE, params: {}, query: {} };
    const open = openOperation({
      ...spec,
      method: "GET",
      response: ANY_BODY,
    });
    expect(open.problems).toStrictEqual([]);
    await expect(open.handle(input)).rejects.toThrow(
      "quiet answered a NOT_FOUND it does not name",
    );
    const named = openOperation({
      ...spec,
      method: "GET",
      problems: ["NOT_FOUND"],
      response: ANY_BODY,
    });
    expect(named.problems).toStrictEqual(["NOT_FOUND"]);
    await expect(named.handle(input)).resolves.toStrictEqual({
      answer: "not-found",
    });
    const upstreamOnly = tokenOperation({
      ...spec,
      problems: ["UPSTREAM_UNAVAILABLE"],
      response: ANY_SCOPED,
    });
    await expect(
      upstreamOnly.handle({ ...input, ...holder("everything") }),
    ).rejects.toThrow("quiet answered a NOT_FOUND it does not name");
  });

  it("throws for a refusal its row does not name, and answers one it does", async () => {
    const spec = {
      id: "door",
      method: "POST",
      path: "/v1/door",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => new Refused("RATE_LIMITED"),
    } as const;
    const input = { ...BARE, params: {}, query: {} };
    await expect(openOperation(spec).handle(input)).rejects.toThrow(
      "door answered a RATE_LIMITED it does not name",
    );
    await expect(
      openOperation({ ...spec, problems: ["CREDENTIALS_REFUSED"] }).handle(
        input,
      ),
    ).rejects.toThrow("door answered a RATE_LIMITED it does not name");
    await expect(
      openOperation({ ...spec, problems: ["RATE_LIMITED"] }).handle(input),
    ).resolves.toStrictEqual({
      answer: "refused",
      code: "RATE_LIMITED",
      retryAfterS: undefined,
      limit: undefined,
    });
  });

  it("throws for a bearer its row does not name, and answers one it does", async () => {
    const spec = {
      id: "door",
      method: "POST",
      path: "/v1/door",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => new WithBearer("in", "the-bearer"),
    } as const;
    const input = { ...BARE, params: {}, query: {} };
    const unnamed = openOperation(spec);
    expect(unnamed.answersBearer).toBe(false);
    await expect(unnamed.handle(input)).rejects.toThrow(
      "door answered a bearer it does not name",
    );
    const named = openOperation({ ...spec, answersBearer: true });
    expect(named.answersBearer).toBe(true);
    await expect(named.handle(input)).resolves.toStrictEqual({
      answer: "body",
      body: "in",
      token: "the-bearer",
    });
  });
});

// Built when a test runs, not while the file is collected (#1844).
function matchRows() {
  return [
    ...operations(),
    openOperation({
      id: "piece",
      method: "GET",
      path: "/v1/pieces/:pieceId",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => "ran",
    }),
  ];
}

describe("matchOperation", () => {
  it("finds the row a path names, with its parameters", () => {
    expect(
      matchOperation("/v1/pieces/01J0ABC", "GET", matchRows()),
    ).toMatchObject({
      found: "row",
      operation: { id: "piece" },
      params: { pieceId: "01J0ABC" },
    });
    expect(matchOperation("/v1/meta", "GET", matchRows())).toMatchObject({
      found: "row",
      operation: { id: "meta" },
      params: {},
    });
  });

  it("leaves out an optional parameter the path does not carry", () => {
    const optional = openOperation({
      id: "optional",
      method: "GET",
      path: "/v1/opt/:a?",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => "ran",
    });
    expect(matchOperation("/v1/opt", "GET", [optional])).toStrictEqual({
      found: "row",
      operation: optional,
      params: {},
    });
    expect(matchOperation("/v1/opt/x", "GET", [optional])).toStrictEqual({
      found: "row",
      operation: optional,
      params: { a: "x" },
    });
  });

  it("matches a path whole", () => {
    for (const path of [
      "/v1/meta/",
      "/v1/meta/x",
      "/v1/pieces/",
      "/v1/pieces/a/b",
      "/x/v1/meta",
    ]) {
      expect(matchOperation(path, "GET", matchRows())).toStrictEqual({
        found: "none",
      });
    }
  });
});

describe("rawQueryOf", () => {
  it("reads a parameter given once as its value, and one given again as every value", () => {
    expect(
      rawQueryOf(new URLSearchParams("a=1&b=2&b=3&c=4&c=5&c=6&d=")),
    ).toStrictEqual({ a: "1", b: ["2", "3"], c: ["4", "5", "6"], d: "" });
  });

  it("keeps a parameter named like an object's own property as a parameter", () => {
    const query = rawQueryOf(
      new URLSearchParams("constructor=1&__proto__=2&__proto__=3&toString=4"),
    );
    expect(Object.getPrototypeOf(query)).toBe(Object.prototype);
    expect(Object.entries(query)).toStrictEqual([
      ["constructor", "1"],
      ["__proto__", ["2", "3"]],
      ["toString", "4"],
    ]);
  });
});

describe("what a row's run may answer beside a body", () => {
  const spec = {
    id: "row",
    method: "POST",
    path: "/v1/row",
    params: z.strictObject({}),
    query: z.strictObject({}),
    body: z.strictObject({}),
    response: ANY_BODY,
  } as const;
  const input = {
    ...BARE,
    readBody: () => Promise.resolve(new TextEncoder().encode("{}")),
    bodyType: "application/json",
    params: {},
    query: {},
  };
  const both = new Error("row creates, or answers a creation, but not both");

  it("is what it made only on a row that creates, and always there", async () => {
    const made = new Created({ id: "a" }, "/v1/row/a");
    const key = newUlid();
    const run = vi.fn((given: { idempotencyKey: string }): unknown =>
      given.idempotencyKey === key ? made : undefined,
    );
    const creating = openOperation({ ...spec, repeats: "header-key", run });
    await expect(
      creating.handle({ ...input, idempotencyKey: key }),
    ).resolves.toStrictEqual({
      answer: "created",
      body: { id: "a" },
      location: "/v1/row/a",
    });
    await expect(
      creating.handle({ ...input, idempotencyKey: newUlid() }),
    ).rejects.toThrow(both);
    const reading = openOperation({ ...spec, run: () => made });
    await expect(reading.handle(input)).rejects.toThrow(both);
  });

  it("is a thrown refusal only on a row that names its code", async () => {
    const refusal = new ControlRefusal("moved on");
    const run = () => Promise.reject(refusal);
    const naming = openOperation({ ...spec, problems: ["CONFLICT"], run });
    await expect(naming.handle(input)).resolves.toStrictEqual({
      answer: "refused",
      code: "CONFLICT",
      retryAfterS: undefined,
      limit: undefined,
    });
    const silent = openOperation({ ...spec, run });
    await expect(silent.handle(input)).rejects.toBe(refusal);
    const other = openOperation({ ...spec, problems: ["LINK_DENIED"], run });
    await expect(other.handle(input)).rejects.toBe(refusal);
  });

  it("is an error that is no refusal, still thrown, on a row that names some", async () => {
    const fault = new Error("no refusal");
    const naming = openOperation({
      ...spec,
      problems: ["CONFLICT"],
      run: () => Promise.reject(fault),
    });
    await expect(naming.handle(input)).rejects.toBe(fault);
  });
});
