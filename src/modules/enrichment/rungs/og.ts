import type { PageExtractor } from "../../../lib/contracts";
import { someExtracted } from "../extracted";
import { readPage, type PageRead } from "../html";

/**
 * The Open Graph rung: the last deterministic one, and the least ambitious.
 *
 * OG tags exist so a link renders nicely in a chat app, which is why almost
 * every page has them and why they carry so little — a title, an image, a
 * description written for a preview card. There is no `material`, no brand
 * field, no composition. This rung is what stops a page yielding *nothing*.
 *
 * **It does not read `og:description`, deliberately.** A description is
 * marketing prose, and a composition parser asked only for a percentage beside
 * words — "20% off" would become a fibre called `off`. Telling a composition
 * from a discount is a semantic judgement, so prose belongs to the model
 * rung and this one stays with what is declared.
 *
 * **Read through the tokenizer, not a pattern** — see `../html.ts` for the
 * measurement. `content=["']([^"']*)["']` stopped at the first apostrophe,
 * so `Men's WoolTech Half Tights` reached the row as `Men` on nine of the
 * 22 eval pages, and `Arc'teryx` as `Arc`. A meta tag's attributes come
 * out of the tokenizer in any order, in either quote, decoded.
 */

const OG = "og:";

/**
Every og:* value on the page, first occurrence winning.
*/
function openGraph(metas: PageRead["metas"]): Map<string, string> {
  const tags = new Map<string, string>();
  for (const attribs of metas) {
    // The whole property is read and the `og:` prefix checked here, rather
    // than matched loosely: a page carrying `property="title"` would
    // otherwise land under the same key `og:title` uses and win, because
    // first occurrence wins.
    const property = attribs.property;
    if (!property?.startsWith(OG)) continue;
    const key = property.slice(OG.length);
    // A property with no content attribute is not a value, and neither is an
    // empty one — storing either would block a later tag that has one.
    const value = attribs.content ?? "";
    if (value !== "" && !tags.has(key)) tags.set(key, value);
  }
  return tags;
}

/**
 * The page's name: its `og:title`, unless that shares no word with the
 * page's `<title>` or its address, when it is a tag the whole site
 * carries (Running Warehouse's is "Contact us via LiveChat!" on every
 * product, design 364's eval) and the `<title>` is the name. The address
 * keeps a good `og:title` on a page whose `<title>` is only the shop's
 * name. The shop's ` | Shop` on a title is the matcher's to drop
 * (`cleanName`).
 */
function pageName(
  url: URL,
  ogTitle: string | undefined,
  title: string | undefined,
) {
  if (title === undefined) return ogTitle;
  if (ogTitle === undefined) return title;
  const known = new Set([...wordsOf(title), ...wordsOf(url.pathname)]);
  return wordsOf(ogTitle).some((word) => known.has(word)) ? ogTitle : title;
}

/**
The letters-and-digits runs, in lower case: split at every other
character, with the empty strings between two of them dropped.
*/
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]/u)
    .filter(Boolean);
}

export const openGraphExtractor: PageExtractor = {
  rung: "og",
  extract(url, html) {
    const page = readPage(html);
    const tags = openGraph(page.metas);
    const name = pageName(url, tags.get("title"), page.title);
    // `og:site_name` is the shop, which is the brand often enough to be
    // worth taking and wrong often enough to be worth saying so: on a
    // multi-brand retailer it is the retailer. A later rung, or a human,
    // overrides it — extraction only ever fills what is blank.
    const brand = tags.get("site_name");
    const imageUrl = tags.get("image");

    return someExtracted({ name, brand, imageUrl });
  },
};
