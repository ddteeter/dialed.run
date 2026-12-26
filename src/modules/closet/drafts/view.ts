import { redirect } from "@tanstack/react-router";

import { garmentCategoryLabels } from "../../../lib/contracts";
import { viewerClockDayLabel, type ViewerZone } from "../../../lib/dates";
import { nowSeconds } from "../../../lib/now";
import type { GarmentLink } from "../components/link-fill";
import { garmentTypeLabels } from "../type-labels";
import type { DraftList, DraftRow } from "./service";

/**
 * What the drafts list says (Design 390.4 4b): pure, so every word and
 * count is tested without a page, and the component only lays them out.
 */

/**
 * A row's tag: its state, or NO READS LEFT for a draft pasted past the
 * runner's reads (395.7), which counts as NEEDS YOU.
 */
export type DraftTag = DraftRow["state"] | "no-reads";

/**
Each tag, in 390.4's and 395.7's words; Mono supplies the capitals.
*/
export const STATE_TAGS: Readonly<Record<DraftTag, string>> = {
  filled: "Filled",
  reading: "[Reading]",
  "needs-you": "Needs you",
  "no-reads": "Link limit reached",
};

export function tagOf(row: DraftRow): DraftTag {
  return row.readsBackAt === undefined ? row.state : "no-reads";
}

/**
"5 drafts", the list's heading.
*/
export function draftsHeading(count: number): string {
  return count === 1 ? "1 draft" : `${String(count)} drafts`;
}

/**
 * The add's way into bulk paste, as `Dotted` draws it: "Paste several
 * links", and after a dot the drafts waiting, when there are any, in the
 * list's own words ("Paste several links · 3 drafts"; the owner's yes,
 * 2026-12-24), so the way back to them names them.
 */
export function severalParts(drafts: number): readonly string[] {
  const several = "Paste several links";
  return drafts === 0 ? [several] : [several, draftsHeading(drafts)];
}

/**
 * The count line's parts, "2 FILLED · 2 READING · 1 NEEDS YOU": each
 * state the list holds, in that order, and none it does not. `Dotted`
 * draws them with a dot and says them with a comma (#1639's glyph check).
 */
export function countLine(rows: readonly DraftRow[]): readonly string[] {
  const counted: [DraftRow["state"], string][] = [
    ["filled", "filled"],
    ["reading", "reading"],
    ["needs-you", "needs you"],
  ];
  return counted
    .map(([state, word]) => {
      const count = rows.filter((row) => row.state === state).length;
      return count === 0 ? "" : `${String(count)} ${word}`;
    })
    .filter((part) => part !== "");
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
 * None for a draft not read yet (NO READS LEFT): its tag says why.
 */
export function subLine(row: DraftRow): string | undefined {
  if (row.readsBackAt !== undefined) return undefined;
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
 * "Read 5 links": a read button's words for the links it will read
 * (390.4, 390.5), and "Read links" for none yet.
 */
export function readLinksLabel(count: number): string {
  if (count === 0) return "Read links";
  return count === 1 ? "Read 1 link" : `Read ${String(count)} links`;
}

/**
 * The NO READS LEFT drafts (395.7, Design 398 a guess): how many, and
 * when the runner's reads come back, the latest should they straddle
 * windows. None when no draft waits.
 */
export function waitingDrafts(
  rows: readonly DraftRow[],
): Readonly<{ count: number; until: number }> | undefined {
  const times = rows
    .map((row) => row.readsBackAt)
    .filter((time) => time !== undefined);
  return times.length === 0
    ? undefined
    : { count: times.length, until: Math.max(...times) };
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

export function draftsPollMs(list: DraftList | undefined): number | false {
  // The query holds no list only before its first answer, which the
  // loader's drafts always are.
  return list?.drafts.some((row) => row.state === "reading") === true
    ? DRAFTS_POLL_MS
    : false;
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
 * link that will not be read: under F's "No reads left" band, with when
 * the runner's reads come back on their clock, for a NO READS LEFT draft
 * (395.7), and under the miss band for the rest.
 */
export function draftLink(
  row: DraftRow,
  poll: NonNullable<GarmentLink["poll"]>,
  viewer: ViewerZone,
  now = nowSeconds(),
): GarmentLink {
  // Told on the link's own field, not under the band that says the link
  // stays on the piece (#2292).
  const denied = row.isLinkDenied === true ? { isDenied: true } : {};
  if (row.read === undefined) {
    return {
      state: "unread",
      values: {},
      ...denied,
      ...(row.readsBackAt !== undefined && {
        readsBackAt: viewerClockDayLabel(row.readsBackAt, viewer, now),
      }),
    };
  }
  return {
    readId: row.read.id,
    state: row.read.state,
    values: row.values,
    ...denied,
    ...(row.read.state === "pending" && { poll }),
  };
}
