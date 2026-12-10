/**
 * A product name as its brand would write it (design 364 §6): the shop's
 * trailing segment ("Rover Tee | Janji", "Rover Tee – Shop Name") and a
 * leading brand ("Janji Rover Tee") are a page's title, not the product's
 * name. Gender and category words stay: "Men's" and "Women's" are often
 * different products, and telling a retailer's long name from the brand's
 * short one is the match decision's job, not this one's.
 *
 * Only what is plainly a title's frame goes, and never the whole name: a
 * name that is nothing but its brand, or nothing but one segment, stays
 * as it was. A shop that leads with the gender ("Men's | ASICS Novablast
 * 3", Fleet Feet) keeps it, in front: "Men's Novablast 3".
 */
export function cleanName(name: string, brand: string | undefined): string {
  const framed = withoutShop(name.trim());
  const lead = GENDER_LEAD.exec(framed);
  if (lead === null) return withoutBrand(framed, brand);
  const rest = framed.slice(lead[0].length);
  return `${lead[1] ?? ""} ${withoutBrand(rest, brand)}`;
}

/**
 * A gender as a title's own segment. Not "Men's Rover Tee": a gender
 * inside a segment is the name's, and stays where it is.
 */
const GENDER = `(?:wo)?men['’]?s|unisex|kids['’]?`;
const GENDER_ONLY = new RegExp(`^(?:${GENDER})$`, "iu");
const GENDER_LEAD = new RegExp(`^(${GENDER}) [|–—] `, "iu");

/**
 * The separators a shop puts between a product and its own name, spaced
 * as titles space them. A hyphen is not one: "ORTShirt - WWM 026" is a
 * product's name, and a hyphenated word is in many more.
 */
const SHOP_SEPARATORS = [" | ", " – ", " — "];

function withoutShop(name: string): string {
  const cut = Math.max(...SHOP_SEPARATORS.map((bar) => name.lastIndexOf(bar)));
  if (cut === -1) return name;
  const before = name.slice(0, cut).trim();
  // "Men's | Novablast 3": what follows the gender is the product.
  return GENDER_ONLY.test(before) ? name : before;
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
  // The brand as a whole word: "On Running Tee" is On's, "Onyx Tee" is not.
  if (!/^[\s:®™-]/u.test(rest)) return name;
  const trimmed = rest.replace(/^[\s:®™-]+/u, "");
  return trimmed === "" ? name : trimmed;
}
