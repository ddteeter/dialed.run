import type { JSX } from "react";

import { Mono, Spoken, WeatherAttribution } from "../../../../ui";
import type { RunnersMatched } from "../view";
import { runnersWords, SCREEN_WORDS } from "../words";

/**
 * B2's RUNNERS IN THESE CONDITIONS (Round 69, 367.4): E1's teal band,
 * retitled, matched on the Call hour's feels-like rather than now's. Its
 * one line is the dialed count and the window the match widened to, "4
 * OF 7 DIALED · LAST 3 DAYS" in MONO.sm, and the credit sits under the
 * band, as E1's does (D-144). Absent under five runners: the route hands
 * nothing in, and the screen draws nothing in its place.
 */
export function CallConditions({
  runners,
}: Readonly<{ runners: RunnersMatched | undefined }>): JSX.Element | undefined {
  if (runners === undefined) return undefined;
  return (
    <div className="flex flex-col gap-2">
      <section
        data-part="call-conditions"
        aria-labelledby="call-conditions-title"
        className="flex flex-col gap-1 rounded-card bg-teal px-5 py-4 text-accent-ink"
      >
        <h2 id="call-conditions-title" className="m-0">
          <Mono step="xs">{SCREEN_WORDS.runnersTitle}</Mono>
        </h2>
        <Mono step="sm" className="font-semibold">
          <Spoken {...runnersWords(runners)} />
        </Mono>
      </section>
      <WeatherAttribution />
    </div>
  );
}
