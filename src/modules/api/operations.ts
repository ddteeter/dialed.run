/**
 * The operation table (design 346, the iOS plan's row cut to what this
 * slice reads): one row per `GET` the API answers. #765 adds the fields
 * the OpenAPI pipeline needs.
 *
 * - `path` is a `URLPattern` pathname with `:camelCase` parameters
 *   (`/v1/pieces/:pieceId`); the contract writes them OpenAPI's way. Its
 *   pattern is compiled once, as the row is built.
 * - `scheme` is the credential the row takes: `none` for `meta` alone;
 *   every other row is `apiToken`, built with `tokenOperation`, and its
 *   `run` is handed the token's holder.
 * - `params` is a strict zod object over the path's parameters, each
 *   percent-decoded: one it refuses, or a broken escape, is `NOT_FOUND`,
 *   and a handler never sees a parameter raw.
 * - `query` is a strict zod object over the raw query, where a repeated
 *   parameter is an array: so an unknown parameter, and one given twice,
 *   are refused by the row's own schema.
 * - `response` is what the row answers, parsed before it is sent: one
 *   schema for a row with no token, one per scope for a token's row, so
 *   a member a scope must not read is refused rather than sent. A row's
 *   `run` answers its body, or `NOT_FOUND` for a thing that exists but
 *   that this holder may not read, which answers as a made-up id does.
 *
 * Each row keeps its schemas, so the table can be read (an OpenAPI
 * document, #765) without running it. The table is built on first use.
 */
import { z } from "zod";

import { apiMetaSchema } from "../../lib/contracts/api-v1/meta";
import type { ApiProblem } from "../../lib/contracts/api-v1/problems";
import {
  apiIdSchema,
  onePieceSchemas,
  pageQueryShape,
  piecesPageSchemas,
} from "../../lib/contracts/api-v1/reads";
import type { ApiTokenScope } from "../../lib/contracts/api-tokens";
import type { TokenHolder } from "../auth/api-tokens";
import { apiMeta } from "./meta";
import { onePiece, piecesPage } from "./pieces";

/**
A query as it arrives: each parameter once, or every value of a repeated one.
*/
export type RawQuery = Readonly<Record<string, string | readonly string[]>>;

/**
What a row's handler is given: the path's parameters as matched, and the raw query.
*/
export interface OperationInput {
  readonly params: Readonly<Record<string, string>>;
  readonly query: RawQuery;
}

/**
What an `apiToken` row's handler is given besides: who the token reads as.
*/
interface Held {
  readonly holder: TokenHolder;
}

export type QueryIssues = NonNullable<ApiProblem["issues"]>;

/**
 * The most issues one 400 lists: an array parameter can fail once per
 * value, and a caller needs the first few, not one per value it sent.
 */
export const ISSUES_MAX = 10;

/**
 * What a row's handler answers: its body; the issues its query failed on;
 * or `not-found`, for path parameters its row refuses or a thing the
 * holder cannot read, which name nothing the API will show.
 */
export type OperationResult =
  | { readonly answer: "body"; readonly body: unknown }
  | { readonly answer: "invalid"; readonly issues: QueryIssues }
  | { readonly answer: "not-found" };

/**
What a row's `run` may answer besides a body: nothing here for this holder.
*/
export const NOT_FOUND = { answer: "not-found" } as const;

interface Row {
  readonly id: string;
  readonly path: string;
  readonly pattern: URLPattern;
  readonly params: z.ZodType;
  readonly query: z.ZodType;
}

/**
A token row's answers, one schema per scope.
*/
export type ScopedResponse = Readonly<Record<ApiTokenScope, z.ZodType>>;

/**
A row that takes no token.
*/
export interface OpenOperation extends Row {
  readonly scheme: "none";
  readonly response: z.ZodType;
  readonly handle: (input: OperationInput) => Promise<OperationResult>;
}

/**
A row behind the `apiToken` gate.
*/
export interface TokenOperation extends Row {
  readonly scheme: "apiToken";
  readonly response: ScopedResponse;
  readonly handle: (input: OperationInput & Held) => Promise<OperationResult>;
}

export type Operation = OpenOperation | TokenOperation;

/**
 * A row's schema for its path's parameters or its query: a strict object,
 * so a member it does not declare is refused. (zod's `$strict` and
 * `$strip` have one shape, so the type names the intent and
 * `test/api/serve.test.ts`' table test holds each row to it.)
 */
type StrictObject<Shape extends z.core.$ZodLooseShape> = z.ZodObject<
  Shape,
  z.core.$strict
>;

/**
 * Each parameter percent-decoded, as `URLPattern` leaves it encoded; or
 * nothing when one is not a valid escape, which names nothing.
 */
function decodedParams(
  params: Readonly<Record<string, string>>,
): Record<string, string> | undefined {
  const decoded = new Map<string, string>();
  for (const [name, value] of Object.entries(params)) {
    try {
      decoded.set(name, decodeURIComponent(value));
    } catch {
      return;
    }
  }
  return Object.fromEntries(decoded);
}

/**
What both builders take, `run` aside.
*/
interface RowSpec<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
> {
  readonly id: string;
  readonly path: string;
  readonly params: StrictObject<Params>;
  readonly query: StrictObject<Query>;
}

/**
The parsed path parameters and query a `run` is handed.
*/
interface Parsed<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
> {
  readonly params: z.output<StrictObject<Params>>;
  readonly query: z.output<StrictObject<Query>>;
}

/**
 * A row's input through its schemas, then `run`: parameters its row
 * refuses are `not-found` before the query is read.
 */
async function answer<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(
  spec: RowSpec<Params, Query>,
  { params, query }: OperationInput,
  response: z.ZodType,
  run: (parsed: Parsed<Params, Query>) => unknown,
): Promise<OperationResult> {
  const named = spec.params.safeParse(decodedParams(params));
  if (!named.success) return NOT_FOUND;
  const parsed = spec.query.safeParse(query);
  if (!parsed.success) {
    return {
      answer: "invalid",
      issues: parsed.error.issues
        .slice(0, ISSUES_MAX)
        .map(({ path, code }) => ({ path: path.map(String), code })),
    };
  }
  const body = await run({ params: named.data, query: parsed.data });
  // A body its schema refuses throws: a reported 500, never a leak.
  return body === NOT_FOUND
    ? NOT_FOUND
    : { answer: "body", body: response.parse(body) };
}

/**
 * A row that takes no token, typed against its own schemas: the handler
 * sees the parsed path parameters and query, and the table sees only
 * `handle`.
 */
export function openOperation<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(
  row: RowSpec<Params, Query> & {
    readonly response: z.ZodType;
    readonly run: (input: Parsed<Params, Query>) => unknown;
  },
): OpenOperation {
  return {
    id: row.id,
    path: row.path,
    pattern: new URLPattern({ pathname: row.path }),
    params: row.params,
    query: row.query,
    response: row.response,
    scheme: "none",
    handle: (input) => answer(row, input, row.response, row.run),
  };
}

/**
 * A row behind the `apiToken` gate: as `openOperation`, and its `run` is
 * handed the holder the gate let through.
 */
export function tokenOperation<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(
  row: RowSpec<Params, Query> & {
    readonly response: ScopedResponse;
    readonly run: (input: Parsed<Params, Query> & Held) => unknown;
  },
): TokenOperation {
  return {
    id: row.id,
    path: row.path,
    pattern: new URLPattern({ pathname: row.path }),
    params: row.params,
    query: row.query,
    response: row.response,
    scheme: "apiToken",
    handle: ({ holder, ...input }) =>
      answer(row, input, row.response[holder.scope], (parsed) =>
        row.run({ ...parsed, holder }),
      ),
  };
}

/**
The table, once built.
*/
const table: { rows?: readonly Operation[] } = {};

/**
 * Every row the API answers, built afresh on each call: `operations()`
 * keeps the first, and a test that reads a row builds its own.
 */
export function operationRows(): readonly Operation[] {
  return [
    openOperation({
      id: "meta",
      path: "/v1/meta",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: apiMetaSchema,
      run: () => apiMeta(),
    }),
    tokenOperation({
      id: "pieces",
      path: "/v1/pieces",
      params: z.strictObject({}),
      query: z.strictObject(pageQueryShape()),
      response: piecesPageSchemas(),
      run: ({ holder, query }) => piecesPage(holder, query),
    }),
    tokenOperation({
      id: "piece",
      path: "/v1/pieces/:pieceId",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject({}),
      response: onePieceSchemas(),
      run: async ({ holder, params }) =>
        (await onePiece(holder, params.pieceId)) ?? NOT_FOUND,
    }),
  ];
}

/**
Every row the API answers, built on first use.
*/
export function operations(): readonly Operation[] {
  table.rows ??= operationRows();
  return table.rows;
}
