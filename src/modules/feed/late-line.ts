/**
 * E1's compact line as the Following feed's loader hands it over: a
 * promise it does not wait for (owner, 2026-11-30, design 306).
 *
 * Its own file, with nothing but a type import, because a route's loader
 * is in the entry chunk: importing this from the line's component file
 * pulled the component, and the Conditions tab it borrows from, into
 * every page's first download (`check:bundle`).
 */
import type { CompactConditions } from "./consensus";

/**
 * The line's request, never rejecting. The server function answers
 * nothing for a weather or match failure already; this covers the request
 * itself being dropped, which would otherwise reach the screen's error
 * boundary over a line that only adds.
 */
export async function lineOrNothing(
  line: Promise<CompactConditions | undefined>,
): Promise<CompactConditions | undefined> {
  let settled: CompactConditions | undefined;
  try {
    settled = await line;
  } catch {
    // Dropped: no line, which is what an absent line already says.
  }
  return settled;
}
