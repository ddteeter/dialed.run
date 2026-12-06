import type { PerformanceSummary } from "./service";

/**
 * Board C's computed badges and its SORT: MOST DIALED (R-185, R46·109m).
 *
 * The board's rule, which no one sets: *"MOST DIALED is the one piece in
 * the visible set with the highest dialed share at ≥5 runs; RETIRE? is any
 * piece at ≥5 runs with dialed ≤25% and the same off-direction on ≥3 of
 * them."* A run counts once it has a verdict: a share of runs nobody
 * judged says nothing.
 *
 * Design 408 (#1650, round 70, as design 342 guessed): a tie for the top
 * share gives no MOST DIALED, since the board says "the one piece"; a piece
 * never dialed is never MOST DIALED; a retired piece wears neither badge,
 * as it is already out of the rotation; and a piece RETIRE? names is not
 * also MOST DIALED.
 */

/**
Judged runs a piece needs before either badge reads it.
*/
export const BADGE_MIN_JUDGED = 5;

/**
RETIRE?'s ceiling on the dialed share, and its floor on runs off one way.
*/
const RETIRE_MAX_SHARE = 0.25;
const RETIRE_MIN_OFF = 3;

export type TileBadge = "mostDialed" | "retire";

/**
What a badge reads off a piece: whether it is retired, and its record.
*/
export interface BadgeInput {
  id: string;
  retired: boolean;
  summary: PerformanceSummary | undefined;
}

function dialedShare(summary: PerformanceSummary): number {
  return summary.dialedCount / summary.verdictCount;
}

function isRead(piece: BadgeInput): piece is BadgeInput & {
  summary: PerformanceSummary;
} {
  return (
    !piece.retired &&
    piece.summary !== undefined &&
    piece.summary.verdictCount >= BADGE_MIN_JUDGED
  );
}

function isRetireCandidate(summary: PerformanceSummary): boolean {
  return (
    dialedShare(summary) <= RETIRE_MAX_SHARE &&
    Math.max(summary.warmCount, summary.coldCount) >= RETIRE_MIN_OFF
  );
}

/**
 * Each badged piece's badge, from the pieces the grid shows now: MOST
 * DIALED follows the filters, because it is the best of what is in view.
 */
export function tileBadges(
  visible: readonly BadgeInput[],
): Map<string, TileBadge> {
  const badges = new Map<string, TileBadge>();
  const read = visible.filter((piece) => isRead(piece));
  for (const piece of read) {
    if (isRetireCandidate(piece.summary)) badges.set(piece.id, "retire");
  }
  const contenders = read.filter(
    (piece) => !badges.has(piece.id) && piece.summary.dialedCount > 0,
  );
  const top = Math.max(
    ...contenders.map((piece) => dialedShare(piece.summary)),
  );
  const leaders = contenders.filter(
    (piece) => dialedShare(piece.summary) === top,
  );
  // A tie names nobody, so the badge goes only where one piece leads.
  if (leaders.length !== 1) return badges;
  for (const leader of leaders) badges.set(leader.id, "mostDialed");
  return badges;
}

/**
 * SORT: MOST DIALED's order within active or retired: pieces the badges
 * can read (≥5 judged) first; within each side of that, the higher dialed
 * share first, then the more judged runs, which puts a piece judged a few
 * times before one never judged. Equal pieces keep the order they came in.
 *
 * Design 408 (#1650, round 70, as design 342 guessed): one piece
 * dialed once is not ranked over one dialed 9 times in 10, so the
 * badge's floor leads.
 */
export function compareMostDialed(
  a: PerformanceSummary | undefined,
  b: PerformanceSummary | undefined,
): number {
  return (
    standing(b) - standing(a) ||
    shareOf(b) - shareOf(a) ||
    (b?.verdictCount ?? 0) - (a?.verdictCount ?? 0)
  );
}

/**
1 when the badges can read the piece, else 0.
*/
function standing(summary: PerformanceSummary | undefined): number {
  return (summary?.verdictCount ?? 0) >= BADGE_MIN_JUDGED ? 1 : 0;
}

/**
The dialed share, 0 for a piece never judged rather than 0 / 0.
*/
function shareOf(summary: PerformanceSummary | undefined): number {
  return (summary?.dialedCount ?? 0) / Math.max(summary?.verdictCount ?? 0, 1);
}
