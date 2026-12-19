import { eq, isNull, type SQL } from "drizzle-orm";

import { products } from "../../../db/schema-core";
import {
  genderOfName,
  type ProductGender,
} from "../../../lib/contracts/product-genders";
import { isListedName } from "../../../lib/contracts/profanity";
import { normalizeIdentity } from "../../../lib/normalize";

/**
 * A product name as its brand would write it (design 364 §6): the shop's
 * trailing segment ("Rover Tee | Janji", "Rover Tee – Shop Name") and a
 * leading brand ("Janji Rover Tee") are a page's title, not the product's
 * name. Gender and category words stay in the name as written: the
 * gender is read out of it into the identity (`identityName`, design
 * 369), and telling a retailer's long name from the brand's short one is
 * the match decision's job, not this one's.
 *
 * Only what is plainly a title's frame goes, and never the whole name: a
 * name that is nothing but its brand, or nothing but one segment, stays
 * as it was. A gender is never dropped (owner, 2026-12-10: men's and
 * women's cuts are different products): a shop that puts it in its own
 * segment, leading ("Men's | ASICS Novablast 3", Fleet Feet) or trailing
 * ("Rover Tee | Men's"), has it moved to the front: "Men's Novablast 3",
 * "Men's Rover Tee".
 */
export function cleanName(name: string, brand: string | undefined): string {
  const framed = withoutShop(name.trim());
  const lead = GENDER_LEAD.exec(framed);
  if (lead === null) return withoutBrand(framed, brand);
  const rest = framed.slice(lead[0].length);
  return `${String(lead[1])} ${withoutBrand(rest, brand)}`;
}

/**
 * The separators a shop puts between a product and its own name, spaced
 * as titles space them: a bar, an en dash or an em dash. A hyphen is not
 * one: "ORTShirt - WWM 026" is a product's name, and a hyphenated word is
 * in many more.
 */
const BAR = ` [|–—] `;

/**
 * A gender as a title's own segment. Not "Men's Rover Tee": a gender
 * inside a segment is the name's, and stays where it is.
 */
const GENDER = `(?:wo)?men['’]?s|unisex|kids['’]?`;
const GENDER_ONLY = new RegExp(`^(?:${GENDER})$`, "iu");
const GENDER_LEAD = new RegExp(`^(${GENDER})${BAR}`, "iu");

function withoutShop(name: string): string {
  const cut = lastSegment(name);
  // "Rover Tee | Men's" is no shop's name: the gender is the product's.
  if (cut === undefined || GENDER_ONLY.test(cut[1])) return genderFirst(name);
  const [head] = cut;
  // "Men's | Novablast 3": what follows the gender is the product. Else
  // the shop goes, and a gender it followed leads: "Rover Tee | Men's |
  // Shop" is "Men's | Rover Tee".
  return GENDER_ONLY.test(head) ? name : genderFirst(head);
}

/**
 * A trailing gender segment moved to lead, as a shop that leads with it
 * writes it: "Rover Tee | Men's" is "Men's | Rover Tee".
 */
function genderFirst(name: string): string {
  const cut = lastSegment(name);
  if (cut === undefined || !GENDER_ONLY.test(cut[1])) return name;
  const [head, tail] = cut;
  return `${tail} | ${head}`;
}

/**
The segments either side of a title's last separator, if it has one.
*/
function lastSegment(
  name: string,
): readonly [head: string, tail: string] | undefined {
  // The first `.*` takes all it can, so the bar it leaves is the last.
  // Held to the start, a name with no bar is read once, not again from
  // each of its characters.
  const bar = new RegExp(`^(.*)${BAR}(.*)`, "su").exec(name);
  // Both groups take part in every match, so neither is undefined.
  return bar === null
    ? undefined
    : [String(bar[1]).trim(), String(bar[2]).trim()];
}

function withoutBrand(name: string, brand: string | undefined): string {
  const lead = brand?.trim();
  if (
    lead === undefined ||
    lead === "" ||
    !name.toLowerCase().startsWith(lead.toLowerCase())
  )
    return name;
  const rest = name.slice(lead.length);
  const trimmed = rest.replace(/^[\s:®™-]+/u, "");
  // The brand as a whole word, a separator after it: "On Running Tee" is
  // On's, "Onyx Tee" is not. And never the whole name.
  return trimmed === rest || trimmed === "" ? name : trimmed;
}

/**
 * Whether a model name holds a listed word (design 232), as typed and as
 * a save makes the product under it (`cleanName`): both pass the phrase
 * check, or the save makes no shared product.
 */
export function isListedProductName(
  brandName: string,
  productName: string,
): boolean {
  return (
    isListedName(productName) || isListedName(cleanName(productName, brandName))
  );
}

/**
 * A product's identity key from a name as cleaned (`cleanName`): the name
 * without its gender word, normalized (design 369 §1). "Women's Clifton
 * 11" and "Clifton 11" are one key; the gender is the identity's other
 * half.
 */
export function identityName(cleaned: string): string {
  return normalizeIdentity(genderOfName(cleaned).name);
}

/**
 * The products of one gender, none with none (design 369 §3): a product
 * with a gender is only ever that gender's, and one with none only none's.
 */
export function ofGender(gender: ProductGender | undefined): SQL {
  return gender === undefined
    ? isNull(products.gender)
    : eq(products.gender, gender);
}
