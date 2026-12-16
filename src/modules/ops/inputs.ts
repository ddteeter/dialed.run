/**
 * The ops server functions' input contracts, kept out of `functions.ts`,
 * which no test can import (R-41).
 */
import { z } from "zod";

import { rowIdSchema } from "../../lib/ids";
import { seenRevisionSchema } from "../../lib/seen-revision";

/**
 * Which retry a Gave up row asked for (Operator Screens D6: "the retry
 * fits the job"). `again` is the one every job has — for enrichment,
 * Re-fetch page; `extract` is enrichment's Re-run extraction over the
 * stored page, and means nothing for any other job.
 *
 * `tries` is the row's count as the page showed it. A job that gives up
 * again is the same row with more tries, so the count is the row's
 * revision: a press is held to the failure the operator read.
 */
export const gaveUpRetryInput = z.object({
  id: rowIdSchema,
  step: z.enum(["again", "extract"]),
  tries: seenRevisionSchema,
});

export type GaveUpRetry = z.infer<typeof gaveUpRetryInput>;

/**
A Gave up row the operator dropped, at the tries the page showed.
*/
export const gaveUpDropInput = z.object({
  id: rowIdSchema,
  tries: seenRevisionSchema,
});

export type GaveUpDrop = z.infer<typeof gaveUpDropInput>;
