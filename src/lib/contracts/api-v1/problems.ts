/**
 * The read API's errors (design 346 §Host and dispatch): RFC 9457
 * problems, `application/problem+json`. `code` is the stable member a
 * caller switches on; `type` is a URL made from it; `title` is fixed per
 * code (Round 70 #10's words); `detail` never echoes a value the caller
 * sent; `issues` appear on a 400 alone.
 *
 * A contract between deploys and with every caller: within `/v1/` a code
 * is never renamed or repurposed, and a new one is a new member. The codes
 * and their titles are `./problem-table`'s.
 */
import { z } from "zod";

import { API_ORIGIN } from "../../api-origin";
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
