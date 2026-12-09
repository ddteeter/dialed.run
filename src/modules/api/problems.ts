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
What a problem may add to its code's fixed members.
*/
export interface ProblemExtras {
  readonly detail?: string | undefined;
  readonly issues?: ApiProblem["issues"];
  readonly headers?: Readonly<Record<string, string>>;
}

/**
The problem `code` names, as a response.
*/
export function problemResponse(
  code: ApiProblemCode,
  { detail, issues, headers = {} }: ProblemExtras = {},
): Response {
  const { status, title } = API_PROBLEMS[code];
  // Every member, `detail` and `issues` too: JSON leaves out a member
  // whose value is undefined, so an absent one is never sent.
  const body: { [K in keyof ApiProblem]-?: ApiProblem[K] } = {
    type: problemType(code),
    title,
    status,
    code,
    detail,
    issues,
  };
  return Response.json(body, {
    status,
    headers: {
      ...headers,
      "content-type": "application/problem+json",
      "cache-control": NEVER_STORED,
    },
  });
}

/**
`body` as a 200 JSON response.
*/
export function jsonResponse(body: unknown): Response {
  return Response.json(body, {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": NEVER_STORED,
    },
  });
}
