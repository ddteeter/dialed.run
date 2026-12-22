/**
 * A product's gender (design 369): the cut a brand names, which joins the
 * product's identity, and how a name, a page's data or its address says
 * one. Isomorphic: the closet form reads a typed name's word with the
 * same words a save and a read do.
 */
import { z } from "zod";

import { normalizeIdentity } from "../normalize";

/**
 * The genders a product may have. None known is no value (null on the
 * row), and its own identity: a cut named without a gender is a different
 * product from a cut named with one (owner, 2026-12-10).
 */
export const PRODUCT_GENDERS = ["men", "women", "unisex", "kids"] as const;
export type ProductGender = (typeof PRODUCT_GENDERS)[number];
export const productGenderSchema = z.enum(PRODUCT_GENDERS);

/**
 * The words that name each gender (design 369 §1), lower case, with a
 * straight apostrophe standing for either. Built on call, so its strings
 * are not static mutants.
 */
function genderWords(): Readonly<Record<ProductGender, readonly string[]>> {
  return {
    men: ["men's", "mens", "men", "male", "m's"],
    women: ["women's", "womens", "women", "female", "ladies", "w's"],
    unisex: ["unisex"],
    kids: ["kids'", "kids", "youth", "boys'", "girls'", "junior"],
  };
}

/**
 * The gender one whole word names ("Women's", "MALE", "Kids’"), or
 * undefined for any other text, a name holding a word included.
 */
export function genderOfWord(word: string): ProductGender | undefined {
  const folded = word.trim().toLowerCase().replaceAll("’", "'");
  const words = genderWords();
  return PRODUCT_GENDERS.find((gender) => words[gender].includes(folded));
}

/**
 * Every gender word as one alternation, each apostrophe either kind. The
 * order is not the longest first, and need not be: a word is followed by
 * a space or ends the name, so "men" cannot take the start of "men's".
 */
function wordPattern(): string {
  return Object.values(genderWords())
    .flat()
    .map((word) => word.replaceAll("'", "['’]"))
    .join("|");
}

/**
 * A title's separator around a segment: a bar, a dash or a hyphen, spaced.
 */
const SEPARATOR = "[|–—-]";

/**
 * A name's gender, and the name without its word (design 369 §1). The
 * word counts as the name's leading word ("Men's Rover Tee", "Women's Day
 * Tee"), its leading segment ("Men's | Rover Tee") or its trailing segment
 * ("Rover Tee | Men's", "Rover Tee - Women's"); never inside a name
 * ("Mensa Tee"), and never the whole of it: a name that is nothing but a
 * gender, or nothing else that names a product, keeps it and has none.
 */
export function genderOfName(
  name: string,
): Readonly<{ name: string; gender: ProductGender | undefined }> {
  const trimmed = name.trim();
  const words = wordPattern();
  const lead = new RegExp(String.raw`^(${words})\s+(?:${SEPARATOR}\s+)?`, "iu");
  // The spaces before the separator are taken from the first of them
  // only, so a long run of spaces is read once, not again from each.
  const trail = new RegExp(
    String.raw`(?<!\s)\s+${SEPARATOR}\s+(${words})$`,
    "iu",
  );
  const cut = lead.exec(trimmed) ?? trail.exec(trimmed);
  if (cut === null) return { name: trimmed, gender: undefined };
  // The pattern took the spaces beside the word, so the rest is trimmed.
  const rest =
    trimmed.slice(0, cut.index) + trimmed.slice(cut.index + cut[0].length);
  return normalizeIdentity(rest) === ""
    ? { name: trimmed, gender: undefined }
    : { name: rest, gender: genderOfWord(String(cut[1])) };
}

/**
 * The gender a piece of a page's data names: a whole word (a Shopify tag
 * "Mens", JSON-LD's "Female"), or a name's leading or trailing word (a
 * product type "Women's Tops").
 */
export function genderNamedBy(text: string): ProductGender | undefined {
  return genderOfWord(text) ?? genderOfName(text).gender;
}

/**
 * The gender every source that states one agrees on (design 369 §2), or
 * undefined when none states one or two disagree.
 */
export function agreedGender(
  stated: readonly (ProductGender | undefined)[],
): ProductGender | undefined {
  const genders = new Set(stated.filter((gender) => gender !== undefined));
  return genders.size === 1 ? [...genders][0] : undefined;
}

/**
 * The gender an address's path names in a whole segment (`/mens/`,
 * `/Women/`, `/youth/`), in any case. A path whose segments disagree, or
 * an address that does not parse, names none.
 */
export function genderOfPath(
  url: string | undefined,
): ProductGender | undefined {
  // No address is the text "undefined", which parses to nothing.
  const parsed = URL.parse(String(url));
  return parsed === null
    ? undefined
    : agreedGender(
        parsed.pathname.split("/").map((segment) => pathSegmentGender(segment)),
      );
}

/**
The gender one path segment names, of the few a shop's path uses.
*/
function pathSegmentGender(segment: string): ProductGender | undefined {
  return new Map<string, ProductGender>([
    ["men", "men"],
    ["mens", "men"],
    ["women", "women"],
    ["womens", "women"],
    ["unisex", "unisex"],
    ["kids", "kids"],
    ["youth", "kids"],
  ]).get(segment.toLowerCase());
}

/**
 * A read's gender (design 369 §2, owner's call 1): the name's words, the
 * page's data, and a gendered path segment of the address it landed on.
 * Any one that says a gender gives it; two that say different ones give
 * none.
 */
export function readGender(
  read: Readonly<{
    name: string | undefined;
    data: ProductGender | undefined;
    landed: string | undefined;
  }>,
): ProductGender | undefined {
  return agreedGender([
    read.name === undefined ? undefined : genderOfName(read.name).gender,
    read.data,
    genderOfPath(read.landed),
  ]);
}
