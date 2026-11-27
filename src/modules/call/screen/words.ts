/**
 * The words B2's screen draws that `call/evidence`'s table does not hold:
 * each is the text of a Round 62 or 63 ruling (`design/Round 62
 * Rulings.dc.html`, `design/Round 63 Rulings.dc.html`), named in the
 * comment above it. They belong in the evidence table once the
 * contract settles (QUESTIONS.md, A6).
 *
 * Mono captions are typed in sentence case and drawn in capitals by `Mono`,
 * so a screen reader says a word and does not spell one.
 */
export const SCREEN_WORDS = {
  // Round 63, 371: the heading's tag, NO FORECAST, and the sentence
  // under the heading. They replace 366.3's card.
  noForecast: "No forecast",
  noForecastBody:
    "There's no forecast for this hour, so this Call comes from all your runs.",
  // 365: the caption over the why-nots.
  whyNot: "Why not",
  // 362: the line when the runner has verdicts and none counts.
  noneCounted:
    "Verdicts count on runs with conditions. Yours so far have none.",
  // The owner's wording (2026-11-27, by dialog), not a board's: what a
  // screen reader hears after "N more", which draws no subject.
  whyNotOne: "why-not",
  whyNotMany: "why-nots",
} as const;

/**
 * 366.3: the header with no forecast, "PROBABLE · [N RUNS]", with no "IN
 * BAND". The said form drops the mark, as the evidence table's said forms
 * do.
 */
export function allRunsWords(runs: number): { shown: string; said: string } {
  const count = String(runs);
  return {
    shown: `PROBABLE · ${count} RUNS`,
    said: `Probable, ${count} runs`,
  };
}

/**
 * Round 63, 371: the heading's tag, drawn as typed and said with the
 * comma that voices the break before the verb, so the h1 is heard
 * "Borrowed call, Probably wear". The said form adds no word.
 */
export function tagWords(text: string): { shown: string; said: string } {
  return { shown: text, said: `${text},` };
}

/**
 * 365: the words of "N more" (no mark since Round 63, 370), drawn as the board draws them and said
 * with their subject (the owner, 2026-11-27): "2 more why-nots", "1 more
 * why-not".
 */
export function moreWords(count: number): { shown: string; said: string } {
  const shown = `${String(count)} more`;
  const subject =
    count === 1 ? SCREEN_WORDS.whyNotOne : SCREEN_WORDS.whyNotMany;
  return { shown, said: `${shown} ${subject}` };
}

/**
 * 362: the meter's reading, "0 of 15 verdicts counted".
 */
export function countedWords(counted: number, threshold: number): string {
  return `${String(counted)} of ${String(threshold)} verdicts counted`;
}
