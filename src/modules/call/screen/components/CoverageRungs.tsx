import type { JSX } from "react";

import { counted } from "../../../../lib/counted";
import { Bracketed, Mono, Spoken, WeatherAttribution } from "../../../../ui";
import type { CoverageRung } from "../view";
import { ListCaption } from "./ListCaption";
import { SCREEN_WORDS } from "../words";

/**
 * YOUR COVERAGE on the Call tab (Round 69, 363.5): K's ladder, rungs
 * only. One rung per band in the runner's range, gaps included, coldest
 * first: the band, then its verdicts, bracketed ("[3 VERDICTS]"), or
 * NONE YET in the muted ink. No meter, strip, legend or count in all:
 * C0b's card carries the count toward the Call.
 *
 * Under C0b's card below the threshold, and under the Call above it
 * (C0a). The bands are read from the provider's observations, so the
 * credit sits directly under the last rung, at TYPE.small (D-144; Design
 * 429). With no band, nothing.
 */
export function CoverageRungs({
  rungs,
}: Readonly<{ rungs: readonly CoverageRung[] }>): JSX.Element | undefined {
  if (rungs.length === 0) return undefined;
  return (
    <section data-part="coverage" className="flex flex-col">
      <ListCaption>{SCREEN_WORDS.coverage}</ListCaption>
      <ul role="list" className="m-0 flex list-none flex-col p-0">
        {rungs.map((rung) => (
          <Rung key={rung.bandFloorC} rung={rung} />
        ))}
      </ul>
      <div className="pt-2">
        <WeatherAttribution isSmall />
      </div>
    </section>
  );
}

function Rung({ rung }: Readonly<{ rung: CoverageRung }>): JSX.Element {
  return (
    <li className="flex min-h-9 items-center justify-between gap-3 border-b border-hairline">
      <span className="text-body font-semibold">
        <Spoken shown={rung.label} said={rung.said} />
      </span>
      {rung.verdicts === 0 ? (
        <Mono step="xs" className="text-muted">
          {SCREEN_WORDS.noneYet}
        </Mono>
      ) : (
        <Bracketed step="xs">
          {counted(rung.verdicts, "verdict", "verdicts")}
        </Bracketed>
      )}
    </li>
  );
}
