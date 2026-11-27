import { itemFlagSchema } from "../../../lib/contracts";
import type { CohortCell, PieceFact, ResultFact } from "../contract";
import type { BandCount, CallScope, PieceCount } from "./personal";
import type { EstimateAtFeel } from "./shrinkage";

/**
 * The counted facts behind a piece's score, and only those: each is a
 * number the blend read. The evidence lines are templates over them
 * (design 194, "LLM": none in the Call's path).
 */
export interface PieceFacts {
  pieceId: string;
  /**
  The piece's own record, by band (`pieceCounts`).
  */
  counts: readonly PieceCount[];
  /**
  The cohort cell read for the piece's group, if any.
  */
  cell: CohortCell | undefined;
  /**
  The estimate the prior read, if any.
  */
  estimate: EstimateAtFeel | undefined;
}

function pieceFacts(facts: PieceFacts): PieceFact[] {
  return facts.counts.map((count) => ({
    kind: "personal-piece",
    pieceId: facts.pieceId,
    bandFloorC: count.bandFloorC,
    dialed: count.dialed,
    of: count.worn,
  }));
}

function flagFacts(facts: PieceFacts): PieceFact[] {
  return facts.counts.flatMap((count) =>
    itemFlagSchema.options
      .filter((flag) => count.flags[flag] > 0)
      .map((flag) => ({
        kind: "personal-flag",
        pieceId: facts.pieceId,
        bandFloorC: count.bandFloorC,
        flag,
        times: count.flags[flag],
      })),
  );
}

function cohortFacts(cell: CohortCell | undefined): PieceFact[] {
  if (cell === undefined) return [];
  return [
    {
      kind: "cohort-share",
      group: cell.group,
      rung: cell.rung,
      climateZone: cell.climateZone,
      bandFloorC: cell.bandFloorC,
      groupRunners: cell.groupRunners,
      bandRunners: cell.bandRunners,
    },
  ];
}

function estimateFacts(facts: PieceFacts): PieceFact[] {
  if (facts.estimate === undefined) return [];
  return [
    { kind: "estimate", pieceId: facts.pieceId, range: facts.estimate.range },
  ];
}

/**
 * A piece's evidence, in a fixed order: its record band by band (coldest
 * first), its flags the same way (in `itemFlagSchema`'s order within a
 * band), the cohort's share for its group, the estimate.
 *
 * Every fact here is about the piece or its group. The band's own record
 * is the result's (`resultEvidence`).
 */
export function evidenceFor(facts: PieceFacts): PieceFact[] {
  return [
    ...pieceFacts(facts),
    ...flagFacts(facts),
    ...cohortFacts(facts.cell),
    ...estimateFacts(facts),
  ];
}

/**
 * The Call's own evidence: the runner's verdicts in its band and class,
 * once, zeros included, since "none of your runs here" is itself a
 * counted fact. With no forecast there is no band, and so no fact.
 */
export function resultEvidence(
  scope: CallScope | undefined,
  band: BandCount,
): ResultFact[] {
  if (scope === undefined) return [];
  return [
    {
      kind: "personal-band",
      bandFloorC: scope.bandFloorC,
      cold: band.cold,
      dialed: band.dialed,
      warm: band.warm,
    },
  ];
}
