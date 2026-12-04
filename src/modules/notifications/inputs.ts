/**
 * The notifications module's server-function inputs, parsed at the trust
 * boundary (a route file may not declare a schema; see
 * `server-functions-are-glue`).
 */
import { z } from "zod";

import { rowIdSchema } from "../../lib/ids";
import { seenTimeSchema } from "../../lib/seen-revision";

/**
 * Mark all read (#1408): the newest row it would clear, as the list
 * showed it, by its time and id, which is the list's own order. The press
 * marks only the rows at or below it, so a late duplicate leaves unread
 * what arrived, or was raised again, after the page loaded.
 */
export const markAllReadInput = z.object({
  through: z.object({ createdAt: seenTimeSchema, id: rowIdSchema }),
});
