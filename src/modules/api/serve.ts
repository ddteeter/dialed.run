/**
 * The API host's one entry (design 346): `GET /v1/…` through the
 * operation table, every answer JSON or a problem, none stored.
 *
 * The method is asked first, before anything reads a body. A row's path
 * parameters and query are parsed by its own schemas: parameters it
 * refuses are not found, a query it refuses is a 400. An unexpected throw is a reported 500,
 * with the operation's id and never the request or its headers (law 7).
 * The request is its own D1 scope, with no device bookmark: the API sets
 * no cookie.
 */
import { runInD1Scope } from "../../lib/sql/d1-session";
import { matchOperation, rawQueryOf } from "./match";
import type { Operation, QueryIssues } from "./operations";
import { jsonResponse, problemResponse } from "./problems";

export interface ApiDeps {
  readonly operations: readonly Operation[];
  /**
  Reports an unexpected throw (`captureException`'s shape).
  */
  readonly report: (error: unknown, context: Record<string, string>) => void;
}

/**
 * Round 70 #10's sentence for the first parameter that failed. A path's
 * first member is a parameter the row's schema declares: an unknown one
 * fails with an empty path, so no word a caller made up is ever echoed.
 */
function detailOf(issues: QueryIssues): string | undefined {
  const named = issues.find(({ path }) => path.length > 0)?.path[0];
  return named === undefined
    ? undefined
    : `${named} isn’t a value we can read.`;
}

export async function serveApi(
  request: Request,
  deps: ApiDeps,
): Promise<Response> {
  if (request.method !== "GET") {
    return problemResponse("METHOD_NOT_ALLOWED", { headers: { allow: "GET" } });
  }
  const url = new URL(request.url);
  const matched = matchOperation(url.pathname, deps.operations);
  if (matched === undefined) return problemResponse("NOT_FOUND");
  const { operation, params } = matched;
  try {
    const result = await runInD1Scope(undefined, () =>
      operation.handle({ params, query: rawQueryOf(url.searchParams) }),
    );
    switch (result.answer) {
      case "body": {
        return jsonResponse(result.body);
      }
      case "invalid": {
        return problemResponse("INVALID_REQUEST", {
          detail: detailOf(result.issues),
          issues: result.issues,
        });
      }
      case "not-found": {
        return problemResponse("NOT_FOUND");
      }
    }
  } catch (error) {
    deps.report(error, { surface: "api", operation: operation.id });
    return problemResponse("INTERNAL");
  }
}
