import type { JSX } from "react";

import type { Conditions, Units } from "../../../../lib/contracts";
import { bandForms } from "../../../../lib/contracts/measures";
import { bandFloorC } from "../../../../lib/contracts/temperature";
import { Bracketed, Dot, Mono, Spoken } from "../../../../ui";
import { judgedFeelsLikeC } from "../../judged-conditions";

type BandCounts = Readonly<Record<number, number>>;

/**
 * The band's counts once this run's verdict has saved, with this run in
 * them (#1634 A4, the owner, 2026-12-08: the line is stale data, not
 * "before this run"; once the save lands it counts this run).
 *
 * The route reads the counts without this entry (`excludeEntryId`), so a
 * route invalidation would read the same line again: the run is counted
 * in here, by the rule the server bands a verdicted run by, its judged
 * feels-like (`judgedFeelsLikeC`). That is the rule Noted's "1 of 1" is
 * counted by too, so the two say the same thing. A cold or warm verdict
 * can judge the run into a band beside this one, and then this band's
 * counts stand as read.
 */
export function withThisRun(
  counts: BandCounts,
  bandFloor: number,
  run: Readonly<{
    conditions: Conditions | undefined;
    verdict: number | undefined;
  }>,
): BandCounts {
  const { conditions, verdict } = run;
  return conditions === undefined ||
    verdict === undefined ||
    bandFloorC(judgedFeelsLikeC(conditions, verdict)) !== bandFloor
    ? counts
    : { ...counts, [verdict]: (counts[verdict] ?? 0) + 1 };
}

/**
 * A3's line beneath the verdict row: this runner's own verdicts in the
 * run's temperature band (R-97).
 *
 * *"Five states. Your history in this band: [38–46°] · 2 cold · 7 dialed ·
 * 1 warm"* — design round 20 moved it out of the Dialed cell ("the in-band
 * count lives in the line beneath the row, never inside a cell") and the
 * reconciliation sweep found it unbuilt. The data was not: the verdict
 * route has loaded `verdictBandCounts` on every visit since the band
 * counts were written, and discarded it.
 *
 * Counts fold by sign, as the verdict hues do: both cold steps are "cold",
 * both warm steps "warm". The line states how often the runner called it,
 * not by how much.
 *
 * **At zero it says so**, in the words design gave DS2's rail for the same
 * case — "No runs in this band yet." A3's board does not draw its own zero
 * state, and inventing different words for the same fact on a mirrored
 * surface would be the drift this work exists to remove.
 *
 * The measured half is `Mono` at `md`, the mixed-case step: tokens.js makes
 * `xs` and `sm` uppercase and keeps `md` for values that sit inside prose,
 * which this does.
 *
 * **"Five states." is drawn, not said** (#1128, the owner's call,
 * 2026-12-03): heard straight after the five radios it adds nothing. And
 * the zero line, said, names its band ("No runs in 41 to 50 degrees
 * yet."), since "this band" heard alone names none.
 */
export function BandHistory({
  counts,
  bandFloor,
  units,
}: Readonly<{
  counts: BandCounts;
  bandFloor: number;
  units: Units;
}>): JSX.Element {
  const cold = (counts[-2] ?? 0) + (counts[-1] ?? 0);
  const dialed = counts[0] ?? 0;
  const warm = (counts[1] ?? 0) + (counts[2] ?? 0);

  return (
    <p className="m-0 text-small text-muted">
      <span aria-hidden="true">Five states. </span>
      {cold + dialed + warm === 0 ? (
        <Spoken
          shown="No runs in this band yet."
          said={`No runs in ${bandForms(bandFloor, units.temp).said} yet.`}
        />
      ) : (
        <>
          Your history in this band:{" "}
          {/* The counts share this one Mono with the band, so the band's
              brackets are bare: drawn, not said (D-150). */}
          <Mono step="md">
            <Bracketed isBare>
              {/* "38–46°" drawn, "38 to 46 degrees" said (round 53 ·
                  162.3). */}
              <Spoken {...bandForms(bandFloor, units.temp)} />
            </Bracketed>
            {/* Each dot drawn and said as a comma (#1634, A10's pattern). */}
            <Dot />
            {cold} cold
            <Dot />
            {dialed} dialed
            <Dot />
            {warm} warm
          </Mono>
        </>
      )}
    </p>
  );
}
