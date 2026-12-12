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
import { listUpTo, textUpTo } from "../../sized";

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
 * The most a problem body is read to hold: a sentence, a link, a path's
 * depth and a count of issues, each several times what this API writes.
 */
const WORD_MAX = 200;
const SENTENCE_MAX = 2000;
const LINK_MAX = 2048;
const DEPTH_MAX = 32;
const ISSUES_MAX = 100;

/**
One parameter that failed: where, and zod's code for why.
*/
const apiIssueSchema = z.object({
  path: listUpTo(textUpTo(WORD_MAX), DEPTH_MAX),
  code: textUpTo(WORD_MAX),
});

export const apiProblemSchema = z.object({
  type: textUpTo(LINK_MAX).check(z.url()),
  title: textUpTo(WORD_MAX),
  status: z.number().int().gte(100).lte(599),
  detail: textUpTo(SENTENCE_MAX).optional(),
  code: z.enum(apiProblemCodes),
  issues: listUpTo(apiIssueSchema, ISSUES_MAX).optional(),
});

export type ApiProblem = z.infer<typeof apiProblemSchema>;
