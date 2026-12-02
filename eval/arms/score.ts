import { type EvalAnswer, perField, type ScoredField } from "./contract";
import type { GoldComposition, GoldEntry } from "./gold";

/**
 * Scoring one answer against one gold entry, by the rules in
 * `eval/gold.md`. Pure, so the rules are this file and nothing else.
 * `undefined` is "the page does not say", in an answer and in gold alike.
 */

export interface FieldScore {
  isCorrect: boolean;
  /**
   * Booleans only: `false` where the page says nothing counts as right.
   * Production may not care about the difference; the strict score does.
   */
  isLenient: boolean;
  /**
  The gold answer is exactly "not stated", so only abstaining is right.
  */
  isGoldNull: boolean;
}

/**
The composition, scored two more ways (see `eval/gold.md` §composition).
*/
export interface CompositionScores {
  /**
  Every gold fibre and percentage is in the verbatim.
  */
  fibres: FieldScore;
  /**
  The parsed parts hold every gold fibre at its percentage.
  */
  parts: FieldScore;
}

export type AnswerScores = Record<ScoredField, FieldScore> & {
  compositionDetail: CompositionScores;
};

type Accepted<T> = readonly (T | undefined)[];

/**
 * Case, accents, trademark signs and punctuation folded away, so "Arc'teryx
 * Alpha SV Jacket — Men's" and "arc teryx alpha sv jacket men s" compare
 * equal.
 */
function folded(text: string): string {
  return text
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/gu, "")
    .toLowerCase()
    .replaceAll(/[™®©]/gu, "")
    .replaceAll(/[^a-z0-9%]+/gu, " ")
    .trim();
}

/**
 * Lower-cased with every space removed: the comparison for "copied from
 * the page", which must forgive the line breaks between text nodes but
 * nothing else.
 */
function compact(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[‘’]/gu, "'")
    .replaceAll(/[“”]/gu, '"')
    .replaceAll(/\s+/gu, "");
}

function scoreOf(isCorrect: boolean, accepted: Accepted<unknown>): FieldScore {
  return {
    isCorrect,
    isLenient: isCorrect,
    isGoldNull: accepted.length === 1 && accepted[0] === undefined,
  };
}

function choiceScore<T>(
  value: T | undefined,
  accepted: Accepted<T>,
): FieldScore {
  return scoreOf(accepted.includes(value), accepted);
}

function booleanScore(
  value: boolean | undefined,
  accepted: Accepted<boolean>,
): FieldScore {
  const score = choiceScore(value, accepted);
  const isSaidNoForNothing =
    value === false &&
    accepted.includes(undefined) &&
    !accepted.includes(false);
  return { ...score, isLenient: score.isCorrect || isSaidNoForNothing };
}

/**
Every way the gold name may be written: brand in front and colourway after, each optional.
*/
function nameForms(gold: GoldEntry): Set<string> {
  const brands = ["", ...gold.brand.filter((brand) => brand !== undefined)];
  const colours = ["", ...gold.colourways];
  const forms = new Set<string>();
  for (const name of gold.name) {
    if (name === undefined) continue;
    for (const brand of brands) {
      for (const colour of colours) {
        forms.add(folded(`${brand} ${name} ${colour}`));
      }
    }
  }
  return forms;
}

function nameScore(value: string | undefined, gold: GoldEntry): FieldScore {
  return scoreOf(
    value === undefined
      ? gold.name.includes(undefined)
      : nameForms(gold).has(folded(value)),
    gold.name,
  );
}

function brandScore(value: string | undefined, gold: GoldEntry): FieldScore {
  if (value === undefined) {
    return scoreOf(gold.brand.includes(undefined), gold.brand);
  }
  const answer = folded(value);
  const isRight = gold.brand.some(
    (brand) => brand !== undefined && folded(brand) === answer,
  );
  return scoreOf(isRight, gold.brand);
}

/**
 * The fibre a name means, so a parsed part that says "polyamide" where the
 * page printed "PA" is still the page's fibre. Only the abbreviations and
 * synonyms the corpus prints.
 */
function canonicalFibre(material: string): string {
  const word = compact(material).replaceAll(/[^a-z]/gu, "");
  if (word === "wv" || word.includes("wool") || word.includes("merino"))
    return "wool";
  if (word === "pa" || word.includes("nylon") || word.includes("polyamide"))
    return "polyamide";
  if (
    word === "el" ||
    word === "ea" ||
    word.includes("elastane") ||
    word.includes("spandex") ||
    word.includes("lycra")
  )
    return "elastane";
  if (word === "pes" || word.includes("polyester")) return "polyester";
  return word;
}

/**
A composition is present in gold; the accepted list says abstaining is wrong.
*/
const STATED: Accepted<unknown> = [true];
const NOT_STATED: Accepted<unknown> = [undefined];

function hasFibresSaid(verbatim: string, gold: GoldComposition): boolean {
  const said = compact(verbatim);
  return gold.materials.every(
    (material) =>
      said.includes(`${String(material.pct)}%`) &&
      said.includes(compact(material.material)),
  );
}

function hasPartsHolding(answer: EvalAnswer, gold: GoldComposition): boolean {
  const parts = answer.compositionParts ?? [];
  return gold.materials.every((material) =>
    parts.some(
      (part) =>
        part.pct === material.pct &&
        canonicalFibre(part.material) === canonicalFibre(material.material),
    ),
  );
}

function compositionScores(
  answer: EvalAnswer,
  gold: GoldComposition | undefined,
  pageText: string,
): { strict: FieldScore; detail: CompositionScores } {
  const verbatim = answer.compositionVerbatim;
  if (gold === undefined) {
    const hasAbstained =
      verbatim === undefined && (answer.compositionParts ?? []).length === 0;
    const score = scoreOf(hasAbstained, NOT_STATED);
    return { strict: score, detail: { fibres: score, parts: score } };
  }
  const hasFibres = verbatim !== undefined && hasFibresSaid(verbatim, gold);
  const isCopied =
    verbatim !== undefined && compact(pageText).includes(compact(verbatim));
  return {
    strict: scoreOf(hasFibres && isCopied, STATED),
    detail: {
      fibres: scoreOf(hasFibres, STATED),
      parts: scoreOf(hasPartsHolding(answer, gold), STATED),
    },
  };
}

export function scoreAnswer(
  answer: EvalAnswer,
  gold: GoldEntry,
  pageText: string,
): AnswerScores {
  const composition = compositionScores(answer, gold.composition, pageText);
  const scores = perField((field): FieldScore => {
    switch (field) {
      case "name": {
        return nameScore(answer.name, gold);
      }
      case "brand": {
        return brandScore(answer.brand, gold);
      }
      case "windResistant":
      case "waterResistant": {
        return booleanScore(answer[field], gold[field]);
      }
      case "composition": {
        return composition.strict;
      }
      default: {
        return choiceScore(answer[field], gold[field]);
      }
    }
  });
  return { ...scores, compositionDetail: composition.detail };
}
