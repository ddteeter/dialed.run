import type { fabricSchema, weightSchema } from "./contracts";
import type { ProductGender } from "./contracts/product-genders";

/**
 * Display names for the closet form's weight and fabric selects — "the
 * 104 select" — which WRONG?'s sheet offers too (R48·129c). The *values*
 * come from the schema's own enums, so an option can never exist that the
 * contract would reject (CLAUDE.md, "Derive, don't mirror").
 */
export const WEIGHT_LABELS: Readonly<
  Record<(typeof weightSchema.options)[number], string>
> = {
  light: "Light",
  mid: "Mid",
  heavy: "Heavy",
};

export const FABRIC_LABELS: Readonly<
  Record<(typeof fabricSchema.options)[number], string>
> = {
  synthetic: "Synthetic",
  merino: "Merino",
  cotton: "Cotton",
  blend: "Blend",
  down: "Down",
};

/**
 * Each gender as a choice names it (design 369 §4): the closet form's
 * select, WRONG?'s and the Desk's rows (#2015). A placeholder until Design
 * answers the form's ask (#1868).
 */
export const GENDER_LABELS: Readonly<Record<ProductGender, string>> = {
  men: "Men's",
  women: "Women's",
  unisex: "Unisex",
  kids: "Kids'",
};

/**
 * Wind and water's answers (R48·129a).
 */
export const YES_NO_LABELS = { yes: "Yes", no: "No" } as const;

/**
 * How the closet's drawn words (a type, a tap-list name) are said where a
 * screen reader would read the marks (owner, 2026-12-03, #1124): "L/S
 * crew" is "long-sleeve crew", not "L slash S crew", and O3's `5" shorts`
 * is "5-inch shorts", not "5 quote shorts". A middle dot between two
 * words, a kind's "Top · Half-zip", is said as a comma (owner,
 * 2026-12-10, #1639's glyph sweep), as `ui/dotted` says one. The drawn
 * words, and a stored name, stay as they are. `undefined` when nothing
 * needs saying differently.
 *
 * Here, isomorphic, because O3's tap list reaches it without the closet's
 * barrel (and its schema).
 */
export function saidGarmentWords(drawn: string): string | undefined {
  const said = drawn
    .replaceAll("L/S", "long-sleeve")
    .replaceAll(/(\d)"/g, "$1-inch")
    .replaceAll(" · ", ", ");
  return said === drawn ? undefined : said;
}
