/**
 * The operation table (design 346, the iOS plan's row cut to what this
 * slice reads): one row per `GET` the API answers. #765 adds the fields
 * the OpenAPI pipeline needs.
 *
 * - `path` is a `URLPattern` pathname with `:camelCase` parameters
 *   (`/v1/pieces/:pieceId`); the contract writes them OpenAPI's way.
 * - `scheme` is the credential the row takes: `none` for `meta` alone.
 *   `apiToken` arrives with the token gate.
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
What a row's handler is given: the path's parameters and the raw query.
*/
export interface OperationInput {
  readonly params: Readonly<Record<string, string>>;
  readonly query: RawQuery;
}

export type QueryIssues = NonNullable<ApiProblem["issues"]>;

/**
What a row's handler answers: its body, or the issues its query failed on.
*/
export type OperationResult =
  | { readonly ok: true; readonly body: unknown }
  | { readonly ok: false; readonly issues: QueryIssues };

export interface Operation {
  readonly id: string;
  readonly path: string;
  readonly scheme: "none";
  readonly handle: (input: OperationInput) => Promise<OperationResult>;
}

/**
 * A row, typed against its own query schema: the handler sees the parsed
 * query, and the table sees only `handle`.
 */
export function operation<Query>(row: {
  readonly id: string;
  readonly path: string;
  readonly scheme: "none";
  readonly query: z.ZodType<Query>;
  readonly run: (input: {
    readonly params: Readonly<Record<string, string>>;
    readonly query: Query;
  }) => unknown;
}): Operation {
  return {
    id: row.id,
    path: row.path,
    scheme: row.scheme,
    handle: async ({ params, query }) => {
      const parsed = row.query.safeParse(query);
      if (!parsed.success) {
        return {
          ok: false,
          issues: parsed.error.issues.map(({ path, code }) => ({
            path: path.map(String),
            code,
          })),
        };
      }
      return { ok: true, body: await row.run({ params, query: parsed.data }) };
    },
  };
}

export const OPERATIONS: readonly Operation[] = [
  operation({
    id: "meta",
    path: "/v1/meta",
    scheme: "none",
    query: z.strictObject({}),
    run: () => apiMeta(),
  }),
];
