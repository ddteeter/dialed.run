import { Suspense, use } from "react";
import type { JSX } from "react";

import type { Units } from "../../../../lib/contracts";
import { WeatherAttribution } from "../../../../ui";
import type { CompactConditions as Matched } from "../compact-conditions";
import { matchedConditions, SameConditionsEyebrow } from "./ConditionsTab";

/**
 * E1's compact line (FEED-9), composed as the E2 frame draws it on
 * `Remaining Screens` — the teal band under the tabs, the SAME CONDITIONS
 * eyebrow without a window, and one sentence — and placed at the top of
 * Following, above the posts (design deltas: E1 draws no conditions line
 * of its own). Teal, because it is a match; nothing when there is none.
 */
export function CompactConditions({
  result,
  units,
  isCreditRepeated,
}: Readonly<{
  result: Matched;
  units: Units;
  /**
  A post already carries the heard credit, so this one is drawn, unheard (R-179).
  */
  isCreditRepeated: boolean;
}>): JSX.Element {
  // Round 25's "in the last 3 days"; two weeks when the match had to widen,
  // as Your conditions says it ("looks back two weeks").
  const when =
    result.windowDays === 14 ? "in the last 2 weeks" : "in the last 3 days";
  // The credit sits under the band rather than on it: the band and its
  // sentence are the provider's readings, and `--muted` on teal is not a
  // pairing T1 clears for text (D-144).
  return (
    <div className="flex flex-col gap-2">
      <div
        data-part="compact-conditions"
        className="flex flex-col gap-1 rounded-card bg-teal px-5 py-4 text-accent-ink"
      >
        <SameConditionsEyebrow band={result.band} units={units} />
        <p className="m-0 text-body font-semibold">
          {`${String(result.runners)} runners logged ${matchedConditions(result.band, units)} ${when}.`}
        </p>
      </div>
      <WeatherAttribution isRepeat={isCreditRepeated} />
    </div>
  );
}

/**
 * The line's request, as the loader hands it over: never rejecting. The
 * server function answers nothing for a weather or match failure already;
 * this covers the request itself being dropped, which would otherwise
 * reach the screen's error boundary over a line that only adds.
 */
export async function lineOrNothing(
  line: Promise<Matched | undefined>,
): Promise<Matched | undefined> {
  let settled: Matched | undefined;
  try {
    settled = await line;
  } catch {
    // Dropped: no line, which is what an absent line already says.
  }
  return settled;
}

/**
 * The line as the Following feed's loader hands it over: a promise it did
 * not wait for (owner, 2026-11-30), because the reading for now can cost a
 * provider call (design 306). Nothing is drawn until it settles, and
 * nothing after when there is no match; it appears when ready. The
 * promise never rejects (`compactConditions`).
 */
export function LateCompactConditions({
  line,
  units,
  isCreditRepeated,
}: Readonly<{
  line: Promise<Matched | undefined>;
  units: Units;
  isCreditRepeated: boolean;
}>): JSX.Element {
  return (
    <Suspense>
      <SettledLine
        line={line}
        units={units}
        isCreditRepeated={isCreditRepeated}
      />
    </Suspense>
  );
}

function SettledLine({
  line,
  units,
  isCreditRepeated,
}: Readonly<{
  line: Promise<Matched | undefined>;
  units: Units;
  isCreditRepeated: boolean;
}>) {
  const result = use(line);
  return result === undefined ? undefined : (
    <CompactConditions
      result={result}
      units={units}
      isCreditRepeated={isCreditRepeated}
    />
  );
}
