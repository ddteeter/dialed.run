/**
 * The operation table (design 346, the iOS plan's row cut to what this
 * slice reads): one row per `GET` the API answers. #765 adds the fields
 * the OpenAPI pipeline needs.
 *
 * - `path` is a `URLPattern` pathname with `:camelCase` parameters
 *   (`/v1/pieces/:pieceId`); the contract writes them OpenAPI's way.
 * - `scheme` is the credential the row takes: `none` for `meta` alone.
 *   `apiToken` arrives with the token gate.
 * - `params` is a strict zod object over the path's parameters, each
 *   percent-decoded: one it refuses, or a broken escape, is `NOT_FOUND`,
 *   and a handler never sees a parameter raw.
 * - `query` is a strict zod object over the raw query, where a repeated
 *   parameter is an array: so an unknown parameter, and one given twice,
 *   are refused by the row's own schema.
 */
import { z } from "zod";

import type { ApiProblem } from "../../lib/contracts/api-v1/problems";
import { apiMeta } from "./meta";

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

export type QueryIssues = NonNullable<ApiProblem["issues"]>;

/**
 * What a row's handler answers: its body; the issues its query failed on;
 * or `not-found`, for path parameters its row refuses, which name no
 * thing the API holds.
 */
export type OperationResult =
  | { readonly answer: "body"; readonly body: unknown }
  | { readonly answer: "invalid"; readonly issues: QueryIssues }
  | { readonly answer: "not-found" };

export interface Operation {
  readonly id: string;
  readonly path: string;
  readonly scheme: "none";
  readonly handle: (input: OperationInput) => Promise<OperationResult>;
}

/**
 * A row's schema for its path's parameters or its query: a strict object,
 * so a member it does not declare is refused. (zod's `$strict` and
 * `$strip` have one shape, so the type names the intent and
 * `test/api/operations.test.ts`' table test holds each row to it.)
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
 * A row, typed against its own schemas: the handler sees the parsed path
 * parameters and query, and the table sees only `handle`. Parameters its
 * row refuses are `not-found` before the query is read.
 */
export function operation<
  Params extends z.core.$ZodLooseShape,
  Query extends z.core.$ZodLooseShape,
>(row: {
  readonly id: string;
  readonly path: string;
  readonly scheme: "none";
  readonly params: StrictObject<Params>;
  readonly query: StrictObject<Query>;
  readonly run: (input: {
    readonly params: z.output<StrictObject<Params>>;
    readonly query: z.output<StrictObject<Query>>;
  }) => unknown;
}): Operation {
  return {
    id: row.id,
    path: row.path,
    scheme: row.scheme,
    handle: async ({ params, query }) => {
      const named = row.params.safeParse(decodedParams(params));
      if (!named.success) return { answer: "not-found" };
      const parsed = row.query.safeParse(query);
      if (!parsed.success) {
        return {
          answer: "invalid",
          issues: parsed.error.issues.map(({ path, code }) => ({
            path: path.map(String),
            code,
          })),
        };
      }
      return {
        answer: "body",
        body: await row.run({ params: named.data, query: parsed.data }),
      };
    },
  };
}

export const OPERATIONS: readonly Operation[] = [
  operation({
    id: "meta",
    path: "/v1/meta",
    scheme: "none",
    params: z.strictObject({}),
    query: z.strictObject({}),
    run: () => apiMeta(),
  }),
];
