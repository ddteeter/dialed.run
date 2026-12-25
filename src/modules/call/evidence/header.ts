/**
 * The confidence header above B2's kit, one per `Confidence`, and the verb
 * the kit is introduced with: `WEAR THIS` when the Call is sure of the
 * runner here, `PROBABLY WEAR` when it leans on others (C1b, O5).
 */
import { CALL_VERDICT_THRESHOLD } from "../../../lib/contracts/profile";
import type { CallResult, CohortRung } from "../contract";
import type { Line } from "./lines";
import { runsWord } from "./lines";
import { fill } from "./words";
import { words } from "./words-data";

/**
 * Below the threshold there is no Call: C0b's count of verdicts still to
 * log. Above it, a title, an optional body and the kit's verb.
 */
export type B2Header =
  | { kind: "count"; title: string; remaining: number; noun: string }
  | {
      kind: "call";
      title: Line;
      body?: Line | undefined;
      verb: string;
    };

function plain(text: string): Line {
  return { shown: text, said: text };
}

function untilFirstCall(verdictsSoFar: number): B2Header {
  const remaining = Math.max(0, CALL_VERDICT_THRESHOLD - verdictsSoFar);
  return {
    kind: "count",
    title: words.untilFirstCall.text,
    remaining,
    noun:
      remaining === 1 ? words.moreVerdictOne.text : words.moreVerdictMany.text,
  };
}

/**
The rungs of the cohort shares behind a kit's picks, one per share.
*/
function shareRungs(result: CallResult): CohortRung[] {
  return result.kit
    .flatMap((piece) => piece.evidence)
    .filter((fact) => fact.kind === "cohort-share")
    .map((fact) => fact.rung);
}

/**
 * A borrowed Call's body, in the owner's words (2026-12-24, #2300). With a
 * forecast it opens on the runner having no verdicts for an hour like
 * this, and counts no runs: the Call's count (judged runs at effort, in
 * the same rain) is not the one the runner sees elsewhere. Then where the
 * kit came from (`borrowedFrom`). One form, drawn and said.
 */
function borrowedBody(result: CallResult): Line {
  const from = borrowedFrom(shareRungs(result));
  return plain(
    result.bandFloorC === undefined
      ? from
      : fill("borrowedNoVerdicts", { from }),
  );
}

/**
 * Where a borrowed Call's kit came from. Other runners are credited only
 * when a cohort share is behind a pick: the runner's climate when any
 * share comes from a zone rung, other runners when all are everyone's.
 * With no share at all the kit came from the closet's estimated ranges
 * (#2282, #2283).
 */
function borrowedFrom(rungs: readonly CohortRung[]): string {
  if (rungs.length === 0) return words.borrowedFromCloset.text;
  const isAllEveryone = rungs.every((rung) => rung === "everyone");
  return fill("borrowedFromRunners", {
    source: isAllEveryone ? words.sourceOthers.text : words.sourceClimate.text,
  });
}

function runsTitle(
  result: CallResult,
  keys: {
    shown: "confident" | "probable";
    said: "confidentSaid" | "probableSaid";
  },
): Line {
  const runs = runsWord(result.personalRunsInBand);
  return {
    shown: fill(keys.shown, { runs: runs.toUpperCase() }),
    said: fill(keys.said, { runs }),
  };
}

/**
 * The header for a result. Only the below-threshold header reads the
 * result's `verdictsSoFar`, the runner's count of verdicts.
 */
export function callHeader(result: CallResult): B2Header {
  switch (result.confidence) {
    case "below-threshold": {
      return untilFirstCall(result.verdictsSoFar);
    }
    case "best-guess": {
      return {
        kind: "call",
        title: plain(words.bestGuess.text),
        body: plain(words.bestGuessBody.text),
        verb: words.probablyWear.text,
      };
    }
    case "borrowed": {
      return {
        kind: "call",
        title: plain(words.borrowed.text),
        body: borrowedBody(result),
        verb: words.probablyWear.text,
      };
    }
    case "probable": {
      return {
        kind: "call",
        title: runsTitle(result, { shown: "probable", said: "probableSaid" }),
        verb: words.probablyWear.text,
      };
    }
    case "confident": {
      return {
        kind: "call",
        title: runsTitle(result, { shown: "confident", said: "confidentSaid" }),
        verb: words.wearThis.text,
      };
    }
  }
}
