/**
 * The read API's errors (design 346 §Host and dispatch): RFC 9457
 * problems, `application/problem+json`. `code` is the stable member a
 * caller switches on; `type` is a URL made from it; `title` is fixed per
 * code (Round 70 #10's words); `detail` never echoes a value the caller
 * sent; `issues` appear on a 400 alone.
 *
 * A contract between deploys and with every caller: within `/v1/` a code
 * is never renamed or repurposed, and a new one is a new member.
 */
import { z } from "zod";

import { API_ORIGIN } from "../../api-origin";

/**
 * Every code. The table below must hold each one and nothing else, which
 * its type makes the compiler check.
 */
export const apiProblemCodes = [
  "INVALID_REQUEST",
  "INVALID_TOKEN",
  "TOKEN_REVOKED",
  "TOKEN_EXPIRED",
  "ACCOUNT_UNAVAILABLE",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "RATE_LIMITED",
  "INTERNAL",
  "UPSTREAM_UNAVAILABLE",
] as const;

export type ApiProblemCode = (typeof apiProblemCodes)[number];

/**
Each code's status and title.
*/
export const API_PROBLEMS = {
  INVALID_REQUEST: {
    status: 400,
    // Owner, 2026-12-07 (#1655): Round 70 #10 words this "{name} isn’t a
    // value we can read.", but a title is fixed per code, so the name goes
    // in `detail`, and only for a parameter the operation declares.
    title: "That isn’t a value we can read.",
  },
  INVALID_TOKEN: { status: 401, title: "No token, or one we don’t know." },
  TOKEN_REVOKED: { status: 401, title: "This token was revoked." },
  TOKEN_EXPIRED: { status: 401, title: "This token expired." },
  ACCOUNT_UNAVAILABLE: { status: 403, title: "This account is closed." },
  NOT_FOUND: { status: 404, title: "Nothing here." },
  METHOD_NOT_ALLOWED: { status: 405, title: "This API only reads." },
  RATE_LIMITED: {
    status: 429,
    title: "Too many requests. Try again in a minute.",
  },
  INTERNAL: { status: 500, title: "Something broke on our side." },
  UPSTREAM_UNAVAILABLE: {
    status: 503,
    title: "Conditions aren’t available right now.",
  },
} as const satisfies Record<ApiProblemCode, { status: number; title: string }>;

/**
`NOT_FOUND` → `https://api.dialed.run/problems/not-found`.
*/
export function problemType(code: ApiProblemCode): string {
  return `${API_ORIGIN}/problems/${code.toLowerCase().replaceAll("_", "-")}`;
}

/**
 * A problem body as a caller parses it. Each of `issues` is a path and
 * zod's issue code (`invalid_type`, `unrecognized_keys`, …), never a
 * value the caller sent. A member it does not name is dropped, not
 * refused: RFC 9457 lets a problem carry more, and a client built today
 * must still read a body a later deploy extends.
 */
/**
One parameter that failed: where, and zod's code for why.
*/
const apiIssueSchema = z.object({
  path: z.array(z.string()),
  code: z.string(),
});

export const apiProblemSchema = z.object({
  type: z.url(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.enum(apiProblemCodes),
  issues: z.array(apiIssueSchema).optional(),
});

export type ApiProblem = z.infer<typeof apiProblemSchema>;
