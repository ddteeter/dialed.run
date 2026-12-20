/**
 * Messages on the dialed-enrichment queue (and its DLQ). A queue body is a
 * trust boundary: the consumer parses with this schema, never casts.
 *
 * The job carries a **pointer, not the work**: the URL lives on the product
 * row (`source_url`), written before the message is sent, so a lost or
 * duplicated message costs nothing — the row is the source of truth, and the
 * hourly sweep re-dispatches anything still `pending`. Same shape as the
 * Strava revocation job, for the same reason.
 *
 * A wire format between two deploys (law 9): a second job type joins as a
 * new variant on `type`, never by changing this one.
 */
import { z } from "zod";

import { rowIdSchema } from "../../lib/ids";
import { LAST_MILLISECOND } from "../../lib/sized";

export const enrichJobSchema = z.object({
  type: z.literal("enrich"),
  productId: rowIdSchema,
  /**
   * When a person asked (epoch ms): a paste or the Desk's Retry. The job
   * reads only a page stored since, and otherwise fetches a fresh one. The
   * sweep's re-sends carry none. Optional, so a message sent before it
   * existed still parses (law 9).
   */
  askedAt: z.number().int().nonnegative().lte(LAST_MILLISECOND).optional(),
});
export type EnrichJob = z.infer<typeof enrichJobSchema>;

/**
 * A pasted link's read (design 318): the pointer is the `link_reads` row,
 * whose URL and `pending` status are written before the send, as the
 * product's are for `enrich`. Added as its own variant (law 9).
 */
export const readLinkJobSchema = z.object({
  type: z.literal("read-link"),
  readId: rowIdSchema,
});
export type ReadLinkJob = z.infer<typeof readLinkJobSchema>;

/**
Every message the queue carries, told apart by `type`.
*/
export const enrichmentMessageSchema = z.discriminatedUnion("type", [
  enrichJobSchema,
  readLinkJobSchema,
]);
export type EnrichmentMessage = z.infer<typeof enrichmentMessageSchema>;
