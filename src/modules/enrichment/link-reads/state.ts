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
 * The state of a read, given what it fills. A read still running inside
 * its deadline is pending whatever it fills already: a save that named
 * its product fills the product's name and brand before the read has
 * answered, and the read may yet fill more. Otherwise a read that has
 * nothing to fill is a miss, as one that failed is (390.3: a partial read
 * shows no band, an empty one does).
 */
export function readStateOf(row: Row, fill: LinkFill, now: number): ReadState {
  if (row.status === "pending" && isWithinDeadline(row.claimedAt, now)) {
    return "pending";
  }
  return Object.keys(fill).length > 0 ? "filled" : "missed";
}
