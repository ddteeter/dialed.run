import { counted } from "../../../../lib/counted";
import { useEffect, useState } from "react";
import type { JSX, RefObject } from "react";

import type { Units } from "../../../../lib/contracts";
import { WeatherAttribution } from "../../../../ui";
import type { CompactConditions as Matched } from "../compact-conditions";
import { feelsConditions, SameConditionsEyebrow } from "./ConditionsTab";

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
          {`${counted(result.runners, "runner", "runners")} logged ${feelsConditions(result.band, units)} ${when}.`}
        </p>
      </div>
      <WeatherAttribution isRepeat={isCreditRepeated} />
    </div>
  );
}

/**
 * The line the Following feed's loader handed over as a promise it did not
 * wait for (owner, 2026-11-30; design 306), as R65·383 lets it in: only if
 * it arrives while the page is at its top and nothing in the Following list
 * (`feed`) has focus. Otherwise it is dropped for that load, so nothing
 * ever pushes the posts out from under a reader. No space is held for it,
 * no placeholder or motion, and nothing announces it.
 *
 * Decided on the client only, after hydration: a line the server streamed
 * in would be swapped in by React's inline script, which no check sees.
 * A new load decides again; until it settles, the last decision stands,
 * so a refresh never takes a line away from under a scrolled reader. The
 * promise never rejects (`lineOrNothing`).
 */
export function useLateLine(
  line: Promise<Matched | undefined>,
  feed: RefObject<HTMLElement | null>,
): Matched | undefined {
  const [kept, keep] = useState<Matched>();
  useEffect(() => {
    let isCurrent = true;
    void line.then((result) => {
      if (isCurrent && isUndisturbed(feed.current)) keep(result);
    });
    return () => {
      isCurrent = false;
    };
  }, [line, feed]);
  return kept;
}

/**
 * At the page's top, with focus outside the list: a line inserted above the
 * posts now moves nothing the reader is on. Under a pixel counts as the
 * top, since a zoomed page can rest a fraction of one down.
 */
function isUndisturbed(feed: HTMLElement | null): boolean {
  return (
    globalThis.scrollY < 1 &&
    feed?.contains(globalThis.document.activeElement) !== true
  );
}
