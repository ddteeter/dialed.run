/**
 * E1's compact line (FEED-9; round 25, "Elsewhere", in R65·383's
 * feels-like words: *"18 runners logged feels 36° damp in the last 3
 * days."*): how many runners logged the viewer's conditions.
 *
 * The same match as Your conditions — the one consensus, not a second
 * count — from the place the profile saved. E1 never asks for a location:
 * a runner with no saved place, no reading there, or too few runners gets
 * no line, which is what an absent line already says.
 *
 * **Late, on purpose** (owner, 2026-11-30). The reading for now can cost a
 * provider call (design 306), so the Following feed's loader hands this
 * over unawaited; the posts never wait for it. It comes in only while the
 * reader hasn't moved (R65·383, `useLateLine`).
 *
 * Index-backed: the profile by its primary key (`conditionsHomeStatement`),
 * the reading by the forecast cache's key, and the entries on
 * `entries_shared_created` (`test/feed/consensus.test.ts` holds the
 * profile's plan and the entries').
 */
import { captureException } from "../../ops/sentry";
import { consensusAt, type ConsensusResult } from "./consensus";
import { conditionsHome } from "./home";

export type CompactConditions = Extract<ConsensusResult, { status: "matched" }>;

/**
 * The line at the viewer's saved place, or none. **Never rejects** (law
 * 5): the loader streams it after the feed, and a rejection there would
 * reach the screen's error boundary over a line that only adds. A failure
 * goes to Sentry with the runner, and the feed draws no line.
 * `consensus` and `report` are parameters so a test can make the read
 * fail and see the report.
 */
export async function compactConditions(
  userId: string,
  nowEpochSeconds: number,
  consensus: typeof consensusAt = consensusAt,
  report: typeof captureException = captureException,
): Promise<CompactConditions | undefined> {
  try {
    const { coords } = await conditionsHome(userId);
    if (coords === undefined) return undefined;
    const result = await consensus(
      coords.lat,
      coords.lng,
      nowEpochSeconds,
      userId,
    );
    return result?.status === "matched" ? result : undefined;
  } catch (error) {
    report(error, { userId, surface: "compact-conditions" });
    return undefined;
  }
}
