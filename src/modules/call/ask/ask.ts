/**
 * What the Call tab is asked, as `/call`'s search params (design 361):
 * the day and time from the hour sheet, and the effort from the segment
 * (Round 69, 366.4). Client-safe, so the route validates its search with
 * it and the server function parses its input with the same schema.
 *
 * A param that does not parse is dropped, not refused: a stale or edited
 * link still opens the tab, at its defaults.
 */
import { z } from "zod";

import { effortSchema } from "../../../lib/contracts";
import { textUpTo } from "../../../lib/sized";

export const CALL_DAYS = ["today", "tomorrow"] as const;
export type CallDay = (typeof CALL_DAYS)[number];

/**
The length of a clock time, "06:15".
*/
const CLOCK_LENGTH = 5;

/**
 * A quarter hour on the runner's clock, "06:15", or "now".
 */
function callTimeSchema() {
  return z.union([
    z.literal("now"),
    // No anchors: the pattern is CLOCK_LENGTH characters, all the text may
    // hold.
    textUpTo(CLOCK_LENGTH).regex(/(?:[01]\d|2[0-3]):(?:00|15|30|45)/u),
  ]);
}
export type CallTime = z.infer<ReturnType<typeof callTimeSchema>>;

export function callAskSchema() {
  return z.object({
    day: z.enum(CALL_DAYS).optional().catch(undefined),
    at: callTimeSchema().optional().catch(undefined),
    effort: effortSchema.optional().catch(undefined),
  });
}
export type CallTabAsk = z.infer<ReturnType<typeof callAskSchema>>;
