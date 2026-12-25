/**
 * The read API's errors (design 346 §Host and dispatch): RFC 9457
 * problems, `application/problem+json`. `code` is the stable member a
 * caller switches on; `type` is a URL made from it; `title` is fixed per
 * code (Round 70 #10's words); `detail` never echoes a value the caller
 * sent; `issues` appear on a 400 alone, and `limit` on a `DAILY_LIMIT`.
 *
 * A contract between deploys and with every caller: within `/v1/` a code
 * is never renamed or repurposed, and a new one is a new member. The codes
 * and their titles are `./problem-table`'s.
 */
import { z } from "zod";

import { API_ORIGIN } from "../../api-origin";
import { listUpTo, textUpTo } from "../../sized";
import { apiProblemCodes, type ApiProblemCode } from "./problem-table";

export {
  API_PROBLEMS,
  apiProblemCodes,
  type ApiProblemCode,
} from "./problem-table";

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
const LIMIT_MAX = 100_000;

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
  limit: z.number().int().gte(1).lte(LIMIT_MAX).optional(),
});

export type ApiProblem = z.infer<typeof apiProblemSchema>;
