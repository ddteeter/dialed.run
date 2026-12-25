/**
 * Every response the API makes: a JSON body, or an RFC 9457 problem from
 * `lib/contracts/api-v1/problems.ts`' table. Each one is
 * `Cache-Control: private, no-store`: nothing a token reads may be kept
 * by the edge or a shared cache (design 346 §Host and dispatch).
 */
import {
  API_PROBLEMS,
  problemType,
  type ApiProblem,
  type ApiProblemCode,
} from "../../lib/contracts/api-v1/problems";

const NEVER_STORED = "private, no-store";

/**
The codes whose status is 401: each one asks for a bearer token.
*/
type UnauthorizedCode = {
  [C in ApiProblemCode]: (typeof API_PROBLEMS)[C]["status"] extends 401
    ? C
    : never;
}[ApiProblemCode];

/**
What a problem may add to its code's fixed members.
*/
interface ProblemExtras {
  readonly detail?: string | undefined;
  readonly issues?: ApiProblem["issues"];
  readonly limit?: ApiProblem["limit"];
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * What a 401 may add besides: `hasCredentials: false` when the request
 * carried no `Authorization` header, so the challenge is a bare `Bearer`
 * (RFC 6750 §3.1: no error code when no credentials came).
 */
interface UnauthorizedExtras extends ProblemExtras {
  readonly hasCredentials?: boolean;
}

/**
A 401's challenge (RFC 6750 §3). No other status carries one.
*/
function challengeOf(hasCredentials: boolean): string {
  return hasCredentials ? 'Bearer error="invalid_token"' : "Bearer";
}

/**
 * The problem `code` names, as a response. Only a 401's code may say
 * whether credentials came.
 */
export function problemResponse<Code extends ApiProblemCode>(
  code: Code,
  extras: Code extends UnauthorizedCode
    ? UnauthorizedExtras
    : ProblemExtras = {},
): Response {
  const {
    detail,
    issues,
    limit,
    headers = {},
    hasCredentials = true,
  }: UnauthorizedExtras = extras;
  const { status, title } = API_PROBLEMS[code];
  // Every member, the optional ones too: JSON leaves out a member
  // whose value is undefined, so an absent one is never sent.
  const body: { [K in keyof ApiProblem]-?: ApiProblem[K] } = {
    type: problemType(code),
    title,
    status,
    code,
    detail,
    issues,
    limit,
  };
  // Set over the caller's, whatever case theirs were written in.
  const sent = new Headers(headers);
  sent.set("content-type", "application/problem+json");
  sent.set("cache-control", NEVER_STORED);
  if (status === 401) sent.set("www-authenticate", challengeOf(hasCredentials));
  return Response.json(body, { status, headers: sent });
}

/**
`body` as a JSON response: a 200, unless `made` says what it created.
*/
export function jsonResponse(
  body: unknown,
  made?: {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
  },
): Response {
  return Response.json(body, {
    status: made?.status ?? 200,
    headers: {
      ...made?.headers,
      "content-type": "application/json",
      "cache-control": NEVER_STORED,
    },
  });
}
