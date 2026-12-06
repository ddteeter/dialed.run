import type { VerdictKind } from "../../../ui";

import { bandForms } from "../../../lib/contracts/measures";
import { bandFloorC, formatTemp } from "../../../lib/contracts/temperature";
import type { Conditions, TempUnit } from "../../../lib/contracts";
import { judgedFeelsLikeC } from "../judged-conditions";

/**
 * How many verdicts of each kind a runner has in one 5°C band.
 *
 * Pure, and in its own file, for two reasons: the profile screen and the
 * Call tab both need this counted the same way — two implementations of
 * it is the rival-truth failure R-10 already cost us once — and nothing
 * here touches `env`, so a component or a jsdom test can import it.
 */
export interface CoverageBand {
  bandFloorC: number;
  /**
  The band as drawn, "41–50°", and as said, "41 to 50 degrees" (round 53 · 162.3).
  */
  label: string;
  said: string;
  /**
  Its floor alone, "41°", for the Call's coverage axis.
  */
  floor: string;
  cold: number;
  dialed: number;
  warm: number;
}

export const BAND_STEP_C = 5;

/**
A band with nothing counted in it yet, its words in the reader's unit.
*/
function emptyBand(floor: number, unit: TempUnit): CoverageBand {
  const { shown, said } = bandForms(floor, unit);
  return {
    bandFloorC: floor,
    label: shown,
    said,
    floor: formatTemp(floor, unit),
    cold: 0,
    dialed: 0,
    warm: 0,
  };
}

export interface CoverageTally {
  bands: ReadonlyMap<number, CoverageBand>;
  /**
  The coldest and warmest band the runner has actually logged in.
  */
  range: { min: number; max: number } | undefined;
}

/**
 * A verdict and the feel it was about, the pair a band counts.
 */
export interface JudgedVerdict {
  judgedFeelsLikeC: number;
  verdict: number;
}

/**
 * Count judged verdicts into bands: cold, dialed or warm in the band of
 * the feel the verdict was about (`judgedFeelsLikeC`).
 */
export function tallyJudged(
  judged: readonly JudgedVerdict[],
  unit: TempUnit,
): CoverageTally {
  const bands = new Map<number, CoverageBand>();
  let range: { min: number; max: number } | undefined;

  for (const { judgedFeelsLikeC: feel, verdict } of judged) {
    const floor = bandFloorC(feel);
    const band = bands.get(floor) ?? emptyBand(floor, unit);
    if (verdict < 0) band.cold += 1;
    else if (verdict > 0) band.warm += 1;
    else band.dialed += 1;
    bands.set(floor, band);
    range = range
      ? { min: Math.min(range.min, floor), max: Math.max(range.max, floor) }
      : { min: floor, max: floor };
  }

  return { bands, range };
}

/**
 * Count entries' verdicts into bands, from the weather cache's
 * observations.
 *
 * An entry lands in the band of the hour its verdict was *about*, not the
 * one its run began in — see `judgedFeelsLikeC`. Entries with no verdict,
 * or whose conditions never resolved, are not counted: the ladder measures
 * what the app has been told, and an unrated run has told it nothing.
 */
export function tallyCoverage(
  entries: readonly { runId: string; verdict: number | null }[],
  observations: ReadonlyMap<string, Conditions>,
  unit: TempUnit,
): CoverageTally {
  const judged: JudgedVerdict[] = [];
  for (const { runId, verdict } of entries) {
    const observation = observations.get(runId);
    if (verdict === null || observation === undefined) continue;
    judged.push({
      judgedFeelsLikeC: judgedFeelsLikeC(observation, verdict),
      verdict,
    });
  }
  return tallyJudged(judged, unit);
}

/**
 * The bands the runner has logged in, coldest first — gaps omitted.
 *
 * What the profile screen shows: a list of what someone has done.
 */
export function bandsAscending(tally: CoverageTally): CoverageBand[] {
  return spanFloors(tally).flatMap((floor) => {
    const band = tally.bands.get(floor);
    return band === undefined ? [] : [band];
  });
}

/**
 * The same span with its gaps present as empty bands.
 *
 * What the ladder shows, and the difference is the whole point of O6: "a
 * runner with 40 verdicts all at 50° is still guessing in January", so the
 * screen has to render the bands they have *not* covered in order to ask
 * for them. Omitting a gap would make the ladder look complete.
 */
export function bandsAscendingWithGaps(
  tally: CoverageTally,
  unit: TempUnit,
): CoverageBand[] {
  return spanFloors(tally).map(
    (floor) => tally.bands.get(floor) ?? emptyBand(floor, unit),
  );
}

/**
 * Every band floor between the coldest and warmest the runner has logged.
 *
 * Bounded by their own history rather than by a fixed scale, because the
 * bands a runner never runs in are not gaps in their data — they are
 * weather they do not have.
 */
function spanFloors(tally: CoverageTally): number[] {
  const { range } = tally;
  if (range === undefined) return [];
  const floors: number[] = [];
  for (let floor = range.min; floor <= range.max; floor += BAND_STEP_C) {
    floors.push(floor);
  }
  return floors;
}

/**
 * How a runner called a band, in one word.
 *
 * Design §AB3 gives each band a single characterisation — "Under-dressed",
 * "Dialed", "Over-dressed" — beside its run count, rather than three
 * competing dot runs. This is the derivation that produces it.
 *
 * **Ties go to the colder end.** `ladderFrom` used to break its ties the
 * same way and no longer does — it now asks for the more extreme band at
 * either end, because overdressing in heat ends a run as surely as
 * underdressing in cold. Whether a band's one-word *verdict* should be
 * symmetric too is a word a user reads, so it is the owner's call: R-60.
 */
export function bandVerdict(band: CoverageBand): VerdictKind {
  if (band.cold >= band.dialed && band.cold >= band.warm) return "cold";
  return band.dialed >= band.warm ? "dialed" : "warm";
}
