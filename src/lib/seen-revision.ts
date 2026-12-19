import { z } from "zod";

import { ControlRefusal, controlRefusalMessage } from "./control-refusal";
import { COUNT_MAX, LAST_SECOND } from "./sized";

/**
 * The state a screen saw, sent back with a press (design 321, #1403,
 * #1404): the revision of the fact it loaded. A write lands only
 * `WHERE <revision> = <seen>` and bumps it, so a late duplicate of an
 * older press (a retry, a replayed POST, a stale tab) finds a newer
 * revision and writes nothing, where a write by bare key let it undo
 * whatever the runner did since.
 *
 * A counter rather than the value: a switch is a boolean, so the value it
 * saw is only the opposite of what it asks, and off → on → off would let
 * the first press's duplicate match again.
 */
export const seenRevisionSchema = z.number().int().nonnegative().lte(COUNT_MAX);

/**
 * A time the screen read, in epoch seconds, sent back with a press so the
 * write is held to it (designs 307 and 324): when a closure, a block or a
 * denial was made, as the page showed it. Enough where the page read the
 * time after it was written: then a late duplicate could match a newer
 * one only if the write, a page load, the press and the rewrite all fell
 * in one second. A value a press's own answer hands back (Undo's) is a
 * revision instead.
 */
export const seenTimeSchema = z.number().int().nonnegative().lte(LAST_SECOND);

/**
 * The cause line of a press its fact has moved on from (owner,
 * 2026-12-01): the control's failure band says it, and the page reloads
 * what it shows.
 */
const CHANGED_SINCE_LOADED = "This changed since the page loaded.";

/**
The refusal a press whose revision has moved on is answered with.
*/
export function changedSinceLoaded(): ControlRefusal {
  return new ControlRefusal(CHANGED_SINCE_LOADED);
}

/**
 * A press, with the page read again if the server refused it: a refusal
 * of a press held to a revision means the screen is behind, and its next
 * press should hold what the page reads now.
 */
export async function whileFresh<T>(
  press: () => Promise<T>,
  onStale: (() => void) | undefined,
): Promise<T> {
  try {
    return await press();
  } catch (error) {
    if (controlRefusalMessage(error) !== undefined) onStale?.();
    throw error;
  }
}
