import { describe, expect, it } from "vitest";
import { z } from "zod";

import { apiMetaSchema } from "../../src/lib/contracts/api-v1/meta";
import { matchOperation, rawQueryOf } from "../../src/modules/api/match";
import { OPERATIONS, operation } from "../../src/modules/api/operations";

/**
 * The operation table (design 346): each row's path, scheme and query,
 * and how a request's path and query reach a row.
 */
describe("the operation table", () => {
  it("has one row per id and per path", () => {
    const ids = OPERATIONS.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const paths = OPERATIONS.map(({ path }) => path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("takes no token for meta alone", () => {
    expect(OPERATIONS.map(({ id, scheme }) => [id, scheme])).toStrictEqual([
      ["meta", "none"],
    ]);
  });

  it("answers meta as its contract says", async () => {
    const meta = OPERATIONS.find(({ id }) => id === "meta");
    const result = await meta?.handle({ params: {}, query: {} });
    expect(result).toStrictEqual({ ok: true, body: { apiVersion: 1 } });
    expect(
      result?.ok === true && apiMetaSchema.parse(result.body),
    ).toStrictEqual({ apiVersion: 1 });
  });

  it("reads a later meta with a member it does not name, but no other version", () => {
    expect(
      apiMetaSchema.parse({ apiVersion: 1, minimumAppVersion: "2.0.0" }),
    ).toStrictEqual({ apiVersion: 1 });
    expect(apiMetaSchema.safeParse({ apiVersion: 2 }).success).toBe(false);
  });

  it("refuses a query its row's schema refuses, with each path and code", async () => {
    const row = operation({
      id: "row",
      path: "/v1/row",
      scheme: "none",
      query: z.strictObject({ n: z.literal("1") }),
      run: () => "ran",
    });
    await expect(
      row.handle({ params: {}, query: { n: "2", extra: "x" } }),
    ).resolves.toStrictEqual({
      ok: false,
      issues: [
        { path: ["n"], code: "invalid_value" },
        { path: [], code: "unrecognized_keys" },
      ],
    });
    await expect(
      row.handle({ params: {}, query: { n: "1" } }),
    ).resolves.toStrictEqual({ ok: true, body: "ran" });
  });

  it("names a path member that is a number as a string", async () => {
    const ones = z.array(z.literal("1"));
    const row = operation({
      id: "row",
      path: "/v1/row",
      scheme: "none",
      query: z.strictObject({ n: ones }),
      run: () => "ran",
    });
    await expect(
      row.handle({ params: {}, query: { n: ["1", "2"] } }),
    ).resolves.toStrictEqual({
      ok: false,
      issues: [{ path: ["n", "1"], code: "invalid_value" }],
    });
  });
});

describe("matchOperation", () => {
  const rows = [
    ...OPERATIONS,
    operation({
      id: "piece",
      path: "/v1/pieces/:pieceId",
      scheme: "none",
      query: z.strictObject({}),
      run: () => "ran",
    }),
  ];

  it("finds the row a path names, with its parameters", () => {
    expect(matchOperation("/v1/pieces/01J0ABC", rows)).toMatchObject({
      operation: { id: "piece" },
      params: { pieceId: "01J0ABC" },
    });
    expect(matchOperation("/v1/meta", rows)).toMatchObject({
      operation: { id: "meta" },
      params: {},
    });
  });

  it("leaves out an optional parameter the path does not carry", () => {
    const optional = operation({
      id: "optional",
      path: "/v1/opt/:a?",
      scheme: "none",
      query: z.strictObject({}),
      run: () => "ran",
    });
    expect(matchOperation("/v1/opt", [optional])?.params).toStrictEqual({});
    expect(matchOperation("/v1/opt/x", [optional])?.params).toStrictEqual({
      a: "x",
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
      expect(matchOperation(path, rows)).toBeUndefined();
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
