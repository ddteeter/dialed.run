/**
 * The API host's one entry (designs 346 and 370): `/v1/…` through the
 * operation table, every answer JSON or a problem, none stored.
 *
 * The path is matched first, then the method (design 370 §A2): a path no
 * row has is not found, and a known path under a method none of its rows
 * answers is a 405 naming those that do. Neither reads a body. Then the
 * row's scheme: an `apiToken` row asks the token gate and a `session` row
 * the session gate, inside the request's D1 scope, between the match and
 * the handler, so a refused credential is a 401 before any 400, and the
 * gate's primary read comes before any core read (whose session then
 * starts from the primary's bookmark). A token the gate lets through is
 * asked of the limiter, and its `last_used_at` is kept alive past the
 * answer, whatever the answer was. A token row's 200 carries an `ETag`,
 * and is a 304 for a caller that already holds it (`./etag`): only after
 * the gate, so a refused token is never told its copy is current. A
 * personal token sent to a `session` row is refused by its shape before
 * the session gate is asked, with the answer an unknown session gets.
 *
 * A weather read that fails on a row that names `UPSTREAM_UNAVAILABLE`
 * is a 503, and its cause is reported the way every throw is; on any
 * other row it is the 500 an unexpected throw is.
 *
 * A row's path parameters, query and body are parsed by its own schemas,
 * in that order and after its gate: parameters it refuses are not found,
 * a query or body it refuses is a 400, and a body past the API's ceiling
 * a 413. Only a row that takes a body reads one. An unexpected throw is a
 * reported 500, with the operation's id (and the runner's, once known)
 * and never the request or its headers (law 7); off a token's row, only
 * the error's class is reported, never what it carries (`classOnly`).
 * The request is its own D1 scope, with no device bookmark: the API sets
 * no cookie.
 */
import { API_TOKEN_PREFIX } from "../../lib/contracts/api-tokens";
import type {
  SessionAnswer,
  SessionGateName,
} from "../../lib/contracts/api-v1/sessions";
import { runInD1Scope } from "../../lib/sql/d1-session";
import type { HolderAnswer, TokenHolder } from "../auth/api-tokens";
import { apiRequestBody } from "../ops/edge";
import type { KeepAlive } from "../ops/sentry";
import { conditional } from "./etag";
import { matchOperation, rawQueryOf } from "./match";
import type {
  Operation,
  OperationInput,
  OperationResult,
  QueryIssues,
} from "./operations";
import { jsonResponse, problemResponse } from "./problems";
import { UpstreamUnavailable } from "./unavailable";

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
  /**
   * The `session` gate: asks the request gate a row names, over the
   * request's headers, and answers by value.
   */
  readonly sessionGate: (
    headers: Headers,
    gate: SessionGateName,
  ) => Promise<SessionAnswer>;
}

/**
`Retry-After` on a token's 429: the limiter's window is a minute.
*/
const RETRY_AFTER_S = 60;

/**
 * A 429, with when to try again: every one says so (D-252). A refusal
 * that did not say waits the token limiter's minute.
 */
function limited(
  code: "DAILY_LIMIT" | "RATE_LIMITED" = "RATE_LIMITED",
  retryAfterS = RETRY_AFTER_S,
  limit?: number,
): Response {
  return problemResponse(code, {
    limit,
    headers: { "retry-after": String(retryAfterS) },
  });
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

function responseOf(result: OperationResult): Response {
  switch (result.answer) {
    case "body": {
      const sent = jsonResponse(result.body);
      if (result.token !== undefined) {
        sent.headers.set("set-auth-token", result.token);
      }
      return sent;
    }
    case "created": {
      const { body, location } = result;
      return jsonResponse(body, { status: 201, headers: { location } });
    }
    case "refused": {
      // Sign-in's refusals refused no bearer, so its 401's challenge is a
      // bare one. Only a 401 carries a challenge: the 403 none.
      const { code, retryAfterS, limit } = result;
      return code === "RATE_LIMITED" || code === "DAILY_LIMIT"
        ? limited(code, retryAfterS, limit)
        : problemResponse(code, { hasCredentials: false });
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
    case "too-large": {
      return problemResponse("PAYLOAD_TOO_LARGE");
    }
    case "served": {
      return result.response;
    }
  }
}

/**
 * Whether the request's bearer is a personal token by its shape: the
 * scheme in any case, then the token's prefix. Nothing is verified.
 */
function isApiTokenBearer(headers: Headers): boolean {
  // No header reads as "null", which is no bearer.
  return new RegExp(`^\\s*bearer\\s+${API_TOKEN_PREFIX}`, "iu").test(
    String(headers.get("authorization")),
  );
}

/**
 * A personal token on a `session` row: the answer an unknown session
 * gets, so it does not say which kind of credential came.
 */
const OTHER_KIND: SessionAnswer = {
  held: false,
  refusal: "AUTH_REQUIRED",
  hasCredentials: true,
};

/**
 * What is reported of a throw on a row that is not a token's: the error's
 * class and nothing it carries (design 370 §A3, law 7). A sign-in's
 * request holds a password and its answer a bearer, a session row's
 * request a bearer, and an error from either side of the exchange may
 * quote any of them; the report's context names the row and the runner.
 */
function classOnly(error: unknown): Error {
  const kind = error instanceof Error ? error.name : typeof error;
  return new Error(`${kind} on an API row`);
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
 * asks. `context` hears the runner (and the token) as soon as a gate
 * lets one through, for the report of a throw after it.
 */
async function answered(
  operation: Operation,
  input: OperationInput,
  headers: Headers,
  deps: ApiDeps,
  context: Record<string, string>,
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
      context.userId = holder.userId;
      context.tokenId = holder.tokenId;
      try {
        return (await deps.withinLimit(holder.tokenId))
          ? await conditional(
              responseOf(await operation.handle({ ...input, holder })),
              headers.get("if-none-match"),
            )
          : limited();
      } finally {
        deps.keepAlive(touched(holder, deps));
      }
    }
    case "session": {
      const gate = isApiTokenBearer(headers)
        ? OTHER_KIND
        : await deps.sessionGate(headers, operation.gate);
      if (!gate.held) {
        return problemResponse(gate.refusal, {
          hasCredentials: gate.hasCredentials,
        });
      }
      const { session } = gate;
      context.userId = session.userId;
      return responseOf(await operation.handle({ ...input, session }));
    }
  }
}

export async function serveApi(
  request: Request,
  deps: ApiDeps,
): Promise<Response> {
  const url = new URL(request.url);
  const matched = matchOperation(url.pathname, request.method, deps.operations);
  if (matched.found === "none") return problemResponse("NOT_FOUND");
  if (matched.found === "method") {
    return problemResponse("METHOD_NOT_ALLOWED", {
      headers: { allow: matched.allow.join(", ") },
    });
  }
  const { operation, params } = matched;
  const context: Record<string, string> = {
    surface: "api",
    operation: operation.id,
  };
  try {
    return await runInD1Scope(undefined, () =>
      answered(
        operation,
        {
          params,
          query: rawQueryOf(url.searchParams),
          readBody: () => apiRequestBody(request),
          bodyType: request.headers.get("content-type") ?? undefined,
          connectingIp: request.headers.get("cf-connecting-ip") ?? undefined,
          ifNoneMatch: request.headers.get("if-none-match") ?? undefined,
          idempotencyKey: request.headers.get("idempotency-key") ?? undefined,
        },
        request.headers,
        deps,
        context,
      ),
    );
  } catch (error) {
    const isUnavailable =
      error instanceof UpstreamUnavailable &&
      operation.problems.includes("UPSTREAM_UNAVAILABLE");
    const thrown: unknown = isUnavailable ? error.cause : error;
    deps.report(
      operation.scheme === "apiToken" ? thrown : classOnly(thrown),
      context,
    );
    return problemResponse(isUnavailable ? "UPSTREAM_UNAVAILABLE" : "INTERNAL");
  }
}
