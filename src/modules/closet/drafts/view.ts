import { redirect } from "@tanstack/react-router";

import { garmentCategoryLabels } from "../../../lib/contracts";
import type { GarmentLink } from "../components/link-fill";
import { garmentTypeLabels } from "../type-labels";
import type { DraftRow, DraftState } from "./service";

/**
 * What the drafts list says (Design 390.4 4b): pure, so every word and
 * count is tested without a page, and the component only lays them out.
 */

/**
Each state's tag, in 390.4's words; Mono supplies the capitals.
*/
export const STATE_TAGS: Readonly<Record<DraftState, string>> = {
  filled: "Filled",
  reading: "[Reading]",
  "needs-you": "Needs you",
};

/**
"5 drafts", the list's heading.
*/
export function draftsHeading(count: number): string {
  return count === 1 ? "1 draft" : `${String(count)} drafts`;
}

/**
 * The count line, "2 FILLED · 2 READING · 1 NEEDS YOU": each state the
 * list holds, in that order, and none it does not.
 */
export function countLine(rows: readonly DraftRow[]): string {
  const counted: [DraftState, string][] = [
    ["filled", "filled"],
    ["reading", "reading"],
    ["needs-you", "needs you"],
  ];
  return counted
    .map(([state, word]) => {
      const count = rows.filter((row) => row.state === state).length;
      return count === 0 ? "" : `${String(count)} ${word}`;
    })
    .filter((part) => part !== "")
    .join(" · ");
}

/**
A row's name: what the read named it, or its link until then.
*/
export function rowName(row: DraftRow): string {
  return row.values.name ?? row.url;
}

/**
 * A row's MONO sub-line: the page being read, what the read found (its
 * brand, and its type or else its category), or that it found nothing.
 */
export function subLine(row: DraftRow): string {
  if (row.state === "reading") return "Reading the page";
  const { brand, type, category } = row.values;
  const kind =
    type === undefined
      ? category && garmentCategoryLabels[category]
      : garmentTypeLabels[type];
  const parts = [brand, kind].filter((part) => part !== undefined);
  return parts.length === 0 ? "Couldn't read the page" : parts.join(" · ");
}

/**
"Add 2 filled pieces", for the FILLED drafts there are.
*/
export function addFilledLabel(count: number): string {
  return count === 1
    ? "Add 1 filled piece"
    : `Add ${String(count)} filled pieces`;
}

/**
 * How often the list asks again: while a draft is READING, every few
 * seconds, and not at all once none is. A read ends by its deadline
 * (`READ_DEADLINE_S`), so the asking ends with it.
 */
export const DRAFTS_POLL_MS = 3000;

export function draftsPollMs(rows: readonly DraftRow[]): number | false {
  return rows.some((row) => row.state === "reading") ? DRAFTS_POLL_MS : false;
}

/**
 * "Add N filled pieces", to the end: the server adds a bounded run a
 * call (`FILLED_ADDS_PER_CALL`), so this asks until none is left. A run
 * that added nothing ends it too, so a draft the server will not add
 * cannot keep it asking.
 */
export async function addEveryFilled(
  addFilled: () => Promise<{ added: number; remaining: number }>,
): Promise<number> {
  let total = 0;
  for (;;) {
    const run = await addFilled();
    total += run.added;
    if (run.remaining === 0 || run.added === 0) return total;
  }
}

/**
One draft of the runner's list, for its own page, if it is there.
*/
export function draftOf(
  drafts: readonly DraftRow[],
  draftId: string,
): DraftRow | undefined {
  return drafts.find((row) => row.id === draftId);
}

/**
 * A draft that is not there (added from another tab, say) is not an
 * error: the runner goes back to the list it left. An assertion, so the
 * route that calls it holds a draft after it with no branch of its own,
 * and nothing here is unreachable.
 */
export function assertDrafted(
  draft: DraftRow | undefined,
): asserts draft is DraftRow {
  if (draft === undefined) redirect({ to: "/closet/drafts", throw: true });
}

/**
 * The runner's draft for its page, or back to the list: the lookup and
 * its redirect run in the draft page's server function, so neither ships
 * in the client entry chunk.
 */
export function draftOrBack(
  drafts: readonly DraftRow[],
  draftId: string,
): DraftRow {
  const draft = draftOf(drafts, draftId);
  assertDrafted(draft);
  return draft;
}

/**
 * What F opens a draft with (24a's `link`): its read's own state and
 * fill, so filled fields carry FROM LINK and a miss shows its band, and
 * the poll only while the read runs. A draft with no read opens as a
 * link that will not be read.
 */
export function draftLink(
  row: DraftRow,
  poll: NonNullable<GarmentLink["poll"]>,
): GarmentLink {
  if (row.read === undefined) return { state: "unread", values: {} };
  return {
    readId: row.read.id,
    state: row.read.state,
    values: row.values,
    ...(row.read.state === "pending" && { poll }),
  };
}
