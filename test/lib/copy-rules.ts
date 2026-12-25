/**
 * The copy rules every user-facing string keeps, on the web and in the iOS
 * app (`docs/product.md`, "Forms & failure"): no "please", "invalid",
 * "error" or "oops", never "like" as a reaction (this product says
 * "useful"; "does not look like" is fine), and no exclamation mark. `copy.test.ts` and `ios-lexicon` both apply them.
 */
const BANNED = /\b(?:please|invalid|error|oops|(?<!\blook )like)\b/iu;

export function wordProblems(text: string): readonly string[] {
  const word = BANNED.exec(text)?.[0];
  return [
    ...(word === undefined ? [] : [`says "${word}"`]),
    ...(text.includes("!") ? ["has an exclamation mark"] : []),
  ];
}
