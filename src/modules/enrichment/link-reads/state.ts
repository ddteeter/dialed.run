import type { linkReads } from "../../../db/schema-core";
import type { LinkFill } from "./fill";
import { READ_DEADLINE_S } from "../../../lib/contracts";

/**
 * What a link's read means to F and to a draft: `filled` when it has
 * something to show, `pending` while it may still, `missed` when it has
 * nothing and will not in time.
 */
export type ReadState = "filled" | "pending" | "missed";

type Row = Pick<typeof linkReads.$inferSelect, "status" | "claimedAt">;

/**
Whether a pending read is still inside its deadline at `now` (seconds).
*/
export function isWithinDeadline(
  claimedAt: number | null | undefined,
  now: number,
): boolean {
  return claimedAt != undefined && now < claimedAt + READ_DEADLINE_S;
}

/**
 * The state of a read, given what it fills. A read that finished with
 * nothing to fill is a miss, as one that failed is (390.3: a partial read
 * shows no band, an empty one does).
 */
export function readStateOf(row: Row, fill: LinkFill, now: number): ReadState {
  if (Object.keys(fill).length > 0) return "filled";
  return row.status === "pending" && isWithinDeadline(row.claimedAt, now)
    ? "pending"
    : "missed";
}
