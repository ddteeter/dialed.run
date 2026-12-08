import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import type { Conditions, Units } from "../../../../lib/contracts";
import { verdictScale } from "../../../../lib/contracts/verdicts";
import {
  Mono,
  SlowLabel,
  Spoken,
  useTappedSlow,
  VerdictLead,
  verdictTextHue,
} from "../../../../ui";
import { BOUND_SEPARATOR } from "../../posted";
import { stripConditions } from "../../conditions/strip";
import { SpokenDistance } from "./SpokenDistance";
import { UnderReview } from "../../entries/components/UnderReview";

/**
 * One run on a profile, the same row on G and H (R55·210): the date is
 * the link, TYPE.body 600 and underlined, and under it one MONO.sm line,
 * conditions · verdict in its colour · distance, with [UNDER REVIEW] at
 * the line's end. About 60 tall: the date keeps its 44 hit area as a
 * line target (N2-01's), not a 44 box. A hairline after each row (the list
 * draws the one above the first). Nothing sits at the far right, so at
 * desk nothing ends up 500 away.
 *
 * While D is slow the date breathes and nothing else moves (round 47
 * #122, X3).
 */
export interface ProfileRun {
  entryId: string;
  day: string;
  distanceM: number;
  indoor: boolean;
  conditions: Conditions | undefined;
  verdict: number | null;
  underReview?: boolean;
}

export function RunRow({
  run,
  units,
}: Readonly<{ run: ProfileRun; units: Units }>): JSX.Element {
  const { isWaiting, onClick } = useTappedSlow();
  return (
    <li
      data-part="run-row"
      className="flex min-h-15 flex-col justify-center gap-1 border-b border-hairline py-2"
    >
      <Link
        to="/feed/entry/$entryId"
        params={{ entryId: run.entryId }}
        onClick={onClick}
        className="target-line inline-block self-start text-body font-semibold text-ink underline underline-offset-4"
      >
        <SlowLabel label={run.day} isWaiting={isWaiting} />
      </Link>
      {/* A flex box, so the mono line sets at MONO.sm's own leading,
          not the row's body leading (R2-FEED-02). */}
      <span data-part="run-meta" className="flex">
        <Mono step="sm" className="text-quiet">
          <RunMeta run={run} units={units} />
        </Mono>
      </span>
    </li>
  );
}

/**
 * The line under the date. Each "·" is bound to what follows it
 * (R55·204's rule), so a wrapped line never ends on one, and is drawn
 * rather than said: a reader hears "Dialed, 8.2 miles", not a lone dot.
 */
export function Separator(): JSX.Element {
  return <span aria-hidden="true">{BOUND_SEPARATOR}</span>;
}

function RunMeta({
  run,
  units,
}: Readonly<{ run: ProfileRun; units: Units }>): JSX.Element {
  const cell = stripConditions(run.conditions, run.indoor, units);
  const verdict = verdictScale.find((step) => step.value === run.verdict);
  return (
    <>
      {cell === undefined ? undefined : (
        <>
          {cell.kind === "indoor" ? (
            <span className="text-muted">Indoor</span>
          ) : (
            <span className="text-dialed-text">
              <Spoken shown={cell.shown} said={cell.said} />
            </span>
          )}
          <Separator />
        </>
      )}
      {verdict === undefined ? undefined : (
        <>
          <span className={verdictTextHue(verdict.value)}>
            <VerdictLead />
            {verdict.label}
          </span>
          <Separator />
        </>
      )}
      <SpokenDistance distanceM={run.distanceM} units={units} />
      {run.underReview === true ? (
        <>
          <Separator />
          <UnderReview />
        </>
      ) : undefined}
    </>
  );
}
