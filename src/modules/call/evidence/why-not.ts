/**
 * "Why not the X?" (B2): the reasoning for a piece the Call left out, kept
 * available without turning the answer into a menu. The answer reads the
 * ranking: what the asked piece's own facts say against it, else what the
 * chosen piece in its group has that it lacks. Every answer's wording is
 * the owner's; the board draws only the question.
 */
import { hasKit, type CallResult, type ScoredPiece } from "../contract";
import { loudestTooMuch, pieceRecord } from "./facts";
import { timesWord } from "./lines";
import { fill } from "./words";

export interface WhyNot {
  question: string;
  answer: string;
}

/**
The answer when the kit has a piece in the asked piece's group.
*/
function againstChosen(
  result: CallResult,
  asked: { piece: ScoredPiece; name: string },
  chosen: { piece: ScoredPiece; name: string },
): string {
  const record = pieceRecord(chosen.piece, result.bandFloorC);
  if (record === undefined) {
    const hasBand = result.bandFloorC !== undefined;
    return fill(hasBand ? "answerRanked" : "answerRankedNoForecast", {
      chosen: chosen.name,
    });
  }
  const counts = {
    chosen: chosen.name,
    name: asked.name,
    dialed: String(record.dialed),
    of: String(record.of),
  };
  const own = pieceRecord(asked.piece, result.bandFloorC);
  if (own === undefined) return fill("answerDialedOnly", counts);
  return fill("answerDialedBoth", {
    ...counts,
    askedDialed: String(own.dialed),
    askedOf: String(own.of),
  });
}

/**
 * The answer for a piece whose group the kit left out. It cites the
 * runner's runs in the band only when there are some: none there, or no
 * forecast and so no band, and it says nothing calls for the piece yet.
 */
function leftOut(result: CallResult, name: string): string {
  const hasRunsInBand =
    result.bandFloorC !== undefined && result.personalRunsInBand > 0;
  return fill(hasRunsInBand ? "answerLeftOut" : "answerLeftOutNoRuns", {
    name,
  });
}

function answerFor(
  result: CallResult,
  asked: { piece: ScoredPiece; name: string },
  names: ReadonlyMap<string, string>,
): string | undefined {
  const flag = loudestTooMuch(
    asked.piece.evidence,
    result.bandFloorC,
    (pieceId) => pieceId === asked.piece.pieceId,
  );
  if (flag !== undefined) {
    return fill("answerFlagged", {
      name: asked.name,
      times: timesWord(flag.times),
    });
  }
  const chosen = result.kit.find((piece) => piece.group === asked.piece.group);
  if (chosen === undefined) return leftOut(result, asked.name);
  const chosenName = names.get(chosen.pieceId);
  return chosenName === undefined
    ? undefined
    : againstChosen(result, asked, { piece: chosen, name: chosenName });
}

/**
 * The question and its answer for a ranked piece the kit left out.
 * Nothing for a chosen piece, a piece the ranking never had, or a piece
 * (or the chosen piece it is weighed against) with no name to say. Nothing
 * at all for a result that offers no kit: nothing was left out of it.
 */
export function whyNot(
  result: CallResult,
  pieceId: string,
  names: ReadonlyMap<string, string>,
): WhyNot | undefined {
  const isChosen = result.kit.some((piece) => piece.pieceId === pieceId);
  if (isChosen || !hasKit(result.confidence)) return undefined;
  const piece = result.ranking.find((ranked) => ranked.pieceId === pieceId);
  const name = names.get(pieceId);
  if (piece === undefined || name === undefined) return undefined;
  const answer = answerFor(result, { piece, name }, names);
  return answer === undefined
    ? undefined
    : { question: fill("whyNotQuestion", { name }), answer };
}
