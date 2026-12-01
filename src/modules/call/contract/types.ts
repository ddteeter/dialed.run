/**
 * The Call's shared contract (design 194): what the scorer reads and what
 * it answers. Types, and two runtime values: `CONFIDENCES`, the list
 * `Confidence` is derived from, and `hasKit`, the one place that says
 * which of them comes with a kit.
 *
 * The scorer, the evidence lines and the replay harness are all built
 * against it, so a change here is a change to all three. A part that
 * needs one asks for it in its design doc and keeps any new type in its
 * own sub-module until the owner approves it.
 */
import type { z } from "zod";

import type {
  ConditionsSource,
  Effort,
  itemFlagSchema,
  UiGroup,
  VerdictValue,
} from "../../../lib/contracts";
import type { PrecipClass } from "../../../lib/contracts/temperature";
import type { TempRange } from "../../../lib/contracts/thermal";

export type ItemFlag = z.infer<typeof itemFlagSchema>;

/**
 * A piece worn on a past run, with the runner's optional flag on it.
 */
export interface WornPiece {
  pieceId: string;
  group: UiGroup;
  flag?: ItemFlag | undefined;
}

/**
 * One of the runner's own runs with a verdict: the personal layer, read
 * live, so a runner's newest verdict changes their next Call.
 */
export interface PersonalRun {
  runId: string;
  /**
   * The run's start, in epoch seconds.
   */
  startedAt: number;
  /**
   * The feel the verdict was given at (`judgedFeelsLikeC`).
   */
  judgedFeelsLikeC: number;
  precip: PrecipClass;
  source: ConditionsSource;
  verdict: VerdictValue;
  effort?: Effort | undefined;
  worn: readonly WornPiece[];
}

/**
 * A piece the Call may choose. Retired pieces are never passed in.
 */
export interface ClosetPiece {
  pieceId: string;
  group: UiGroup;
  /**
   * The stored estimate, else the thermal tables' guess; absent when
   * neither gives one.
   */
  estimate?: TempRange | undefined;
}

/**
 * The cohort's backoff ladder, narrowest first (design 194, "Cohort shape").
 */
export type CohortRung = "zone-and-thermal" | "zone" | "everyone";

/**
 * The cohort's privacy floor (D-108; design 194, "Cohort data"): a cell
 * counted from fewer distinct runners than this is never read, and a
 * cohort share is never shown over fewer. The scorer, the evidence lines
 * and replay all read it here.
 *
 * The same number as the consensus block's `MIN_RUNNERS`, and a second
 * statement of it only because `feed` is being moved (design 261) and
 * nothing in `src` may import it meanwhile. `test/call/scorer/floor.test.ts`
 * pins the two together, so they cannot drift apart silently.
 */
export const COHORT_MIN_RUNNERS = 5;

/**
 * One cohort cell: a feels-like band, a condition class and a garment
 * group, on one rung of the ladder.
 */
export interface CohortCell {
  rung: CohortRung;
  /**
   * Present on the two zone rungs.
   */
  climateZone?: string | undefined;
  /**
   * Present on the narrowest rung: `thermalLevelSchema`'s -2..2.
   */
  thermalLevel?: number | undefined;
  /**
   * `bandFloorC` of the band.
   */
  bandFloorC: number;
  precip: PrecipClass;
  group: UiGroup;
  /**
   * Distinct runners with a counted verdict in this band and class on this
   * rung, whatever they wore.
   */
  bandRunners: number;
  /**
   * Distinct runners among them who wore a piece from this group.
   */
  groupRunners: number;
  /**
   * Verdicts of the counted runs in which this group was worn.
   */
  verdicts: Readonly<Record<VerdictValue, number>>;
}

/**
 * What the Call is asked about. Without a forecast the scorer answers from
 * the runner's bands alone.
 */
export type CallConditions =
  | {
      kind: "forecast";
      tempC: number;
      feelsLikeC: number;
      precipMm: number;
      windKph: number;
    }
  | { kind: "none" };

export interface CallRequest {
  /**
   * The hour the Call answers for, in epoch seconds. A Call is always for
   * an hour, never a day.
   */
  hourStart: number;
  effort?: Effort | undefined;
  conditions: CallConditions;
  runner: {
    thermalLevel?: number | undefined;
    climateZone?: string | undefined;
  };
  history: readonly PersonalRun[];
  closet: readonly ClosetPiece[];
  cohort: readonly CohortCell[];
}

/**
 * How much the Call knows here, least first: the order the replay harness
 * ranks results in. `below-threshold` means too few verdicts for any
 * Call; `best-guess` means none of its own (O5); `borrowed` means none in
 * this band (C1b).
 */
export const CONFIDENCES = [
  "below-threshold",
  "best-guess",
  "borrowed",
  "probable",
  "confident",
] as const;

export type Confidence = (typeof CONFIDENCES)[number];

/**
 * Whether a result at this confidence offers a kit. Below the verdict
 * threshold it does not: the scorer still ranks, and returns no kit
 * (owner, 2026-11-27, #1102). The scorer, the evidence lines and the
 * replay harness all ask here, so the three cannot disagree.
 */
export function hasKit(confidence: Confidence): boolean {
  return confidence !== "below-threshold";
}

/**
 * The band a fact is about, named both ways (owner, 2026-11-27, #1103).
 * Which of the two a line shows is the screen's to decide.
 */
export interface FactBand {
  /**
   * `bandFloorC` of the feel at effort: the band the engine counts runs in
   * and looks cohort cells up in.
   */
  bandFloorC: number;
  /**
   * `bandFloorC` of the hour's feel as forecast, before effort: the weather
   * the runner sees. A hard hour is counted in a warmer band than its
   * weather's, so the two can differ.
   *
   * Every fact of a Call with a forecast is counted in the Call's band and
   * carries the Call's weather band. Absent with no forecast: there is no
   * hour's weather, and a fact then names the band its own runs fell in.
   */
  weatherBandFloorC?: number | undefined;
}

/**
 * A counted fact about the Call as a whole: the runner's own verdicts in
 * its band and class. It is on the result, once, and never on a piece
 * (owner, 2026-11-27, #1102).
 */
export interface ResultFact extends FactBand {
  kind: "personal-band";
  cold: number;
  dialed: number;
  warm: number;
}

/**
 * A counted fact about one piece, or about its garment group.
 */
export type PieceFact =
  | (FactBand & {
      kind: "personal-piece";
      pieceId: string;
      dialed: number;
      of: number;
    })
  | (FactBand & {
      kind: "personal-flag";
      pieceId: string;
      flag: ItemFlag;
      times: number;
    })
  | (FactBand & {
      kind: "cohort-share";
      group: UiGroup;
      rung: CohortRung;
      climateZone?: string | undefined;
      groupRunners: number;
      bandRunners: number;
    })
  | { kind: "estimate"; pieceId: string; range: TempRange };

/**
 * A counted fact behind a pick. Evidence lines are templates over these,
 * never generated text.
 */
export type EvidenceFact = ResultFact | PieceFact;

export interface ScoredPiece {
  pieceId: string;
  group: UiGroup;
  /**
   * Comparable only within one result.
   */
  score: number;
  /**
   * Facts about this piece or its group, and no others.
   */
  evidence: readonly PieceFact[];
}

/**
 * What the runner wore on their too-warm runs in the Call's band and
 * class. The paragraph's warm line reads it: "too warm" is only worth
 * saying when the kit is lighter than what was worn then (owner,
 * 2026-11-26, #1104).
 */
export interface WarmRunsWorn {
  /**
   * `bandFloorC` of the band the runs were in.
   */
  bandFloorC: number;
  /**
   * Each piece worn on those runs, once, with the closet's estimate for
   * it when the closet still holds the piece and has one.
   */
  worn: readonly {
    pieceId: string;
    group: UiGroup;
    estimate?: TempRange | undefined;
  }[];
}

export interface CallResult {
  engineVersion: string;
  hourStart: number;
  /**
   * The Call's band: `bandFloorC` of the hour's feel at the Call's effort.
   * Absent when there is no forecast.
   */
  bandFloorC?: number | undefined;
  /**
   * The same hour's band before effort, the weather's (`FactBand`). Absent
   * when there is no forecast.
   */
  weatherBandFloorC?: number | undefined;
  precip?: PrecipClass | undefined;
  confidence: Confidence;
  /**
   * Every verdict the runner has given: the count `CALL_VERDICT_THRESHOLD`
   * is held against.
   */
  verdictsSoFar: number;
  /**
   * The runner's own counted runs in this band and class.
   */
  personalRunsInBand: number;
  /**
   * Absent when there is no forecast, and so no band.
   */
  warmRuns?: WarmRunsWorn | undefined;
  /**
   * The facts about the Call as a whole. Empty when there is no forecast,
   * and so no band.
   */
  evidence: readonly ResultFact[];
  /**
   * At most one piece per group. Empty when the result offers no kit
   * (`hasKit`): the ranking is still whole.
   */
  kit: readonly ScoredPiece[];
  /**
   * Every candidate, best first. The call log keeps it.
   */
  ranking: readonly ScoredPiece[];
}

/**
 * A scorer version. Pure: the same request always gets the same result.
 */
export type Scorer = (request: CallRequest) => CallResult;
