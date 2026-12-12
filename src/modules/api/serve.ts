/**
 * The API host's one entry (design 346): `GET /v1/…` through the
 * operation table, every answer JSON or a problem, none stored.
 *
 * The method is asked first, before anything reads a body. Then the row,
 * then its scheme: an `apiToken` row asks the gate inside the request's
 * D1 scope, between the match and the handler, so a refused token is a
 * 401 before any 400, and the gate's primary read comes before any core
 * read (whose session then starts from the primary's bookmark). A token
 * the gate lets through is asked of the limiter, and its `last_used_at`
 * is kept alive past the answer, whatever the answer was.
 *
 * A row's path parameters and query are parsed by its own schemas:
 * parameters it refuses are not found, a query it refuses is a 400. An
 * unexpected throw is a reported 500, with the operation's id (and the
 * holder's, once known) and never the request or its headers (law 7).
 * The request is its own D1 scope, with no device bookmark: the API sets
 * no cookie.
 */
import { runInD1Scope } from "../../lib/sql/d1-session";
import type { HolderAnswer, TokenHolder } from "../auth/api-tokens";
import type { KeepAlive } from "../ops/sentry";
import { matchOperation, rawQueryOf } from "./match";
import type {
  Operation,
  OperationInput,
  OperationResult,
  QueryIssues,
} from "./operations";
import { jsonResponse, problemResponse } from "./problems";

export interface ApiDeps {
  readonly operations: readonly Operation[];
  /**
  Reports an unexpected throw (`captureException`'s shape).
  */
  readonly report: (error: unknown, context: Record<string, string>) => void;
  /**
  The `apiToken` gate, over the request's headers.
  */
  readonly gate: (headers: Headers) => Promise<HolderAnswer>;
  /**
  Whether the limiter lets this token make one more request.
  */
  readonly withinLimit: (tokenId: string) => Promise<boolean>;
  /**
  Writes the holder's `last_used_at` when it is due.
  */
  readonly touch: (holder: TokenHolder) => Promise<void>;
  /**
  Keeps that write alive past the answer.
  */
  readonly keepAlive: KeepAlive;
}

/**
`Retry-After` on a 429: the limiter's window is a minute.
*/
const RETRY_AFTER_S = "60";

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

function responseOf(result: OperationResult): Response {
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
}

/**
 * `holder`'s `last_used_at`, kept alive: a failed write is reported and
 * changes no answer (law 5).
 */
async function touched(holder: TokenHolder, deps: ApiDeps): Promise<void> {
  try {
    await deps.touch(holder);
  } catch (error) {
    deps.report(error, {
      surface: "api",
      operation: "last-used",
      tokenId: holder.tokenId,
    });
  }
}

/**
 * The answer for a matched row, by its scheme: an exhaustive switch with
 * no default, so a new scheme does not compile until it says what it
 * asks. `seen` hears the holder as soon as the gate lets one through, for
 * the report of a throw after it.
 */
async function answered(
  operation: Operation,
  input: OperationInput,
  headers: Headers,
  deps: ApiDeps,
  seen: (holder: TokenHolder) => void,
): Promise<Response> {
  switch (operation.scheme) {
    case "none": {
      return responseOf(await operation.handle(input));
    }
    case "apiToken": {
      const gate = await deps.gate(headers);
      if (!gate.held) {
        return problemResponse(gate.refusal, {
          hasCredentials: gate.hasCredentials,
        });
      }
      const { holder } = gate;
      seen(holder);
      try {
        if (!(await deps.withinLimit(holder.tokenId))) {
          return problemResponse("RATE_LIMITED", {
            headers: { "retry-after": RETRY_AFTER_S },
          });
        }
        return responseOf(await operation.handle({ ...input, holder }));
      } finally {
        deps.keepAlive(touched(holder, deps));
      }
    }
  }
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
  const context: Record<string, string> = {
    surface: "api",
    operation: operation.id,
  };
  try {
    return await runInD1Scope(undefined, () =>
      answered(
        operation,
        { params, query: rawQueryOf(url.searchParams) },
        request.headers,
        deps,
        ({ userId, tokenId }) => {
          context.userId = userId;
          context.tokenId = tokenId;
        },
      ),
    );
  } catch (error) {
    deps.report(error, context);
    return problemResponse("INTERNAL");
  }
}
