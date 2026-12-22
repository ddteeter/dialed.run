import { readableText, readPage } from "./html";
import { jsonLdExtractor } from "./rungs/jsonld";
import { shopifyExtractor } from "./rungs/shopify";

/**
 * The most readable text a holding page has, in characters. Measured on
 * the 33 pages production had stored (2026-12-21): the one holding page
 * has 1,007, and the shortest real page has 1,856.
 */
export const HOLDING_PAGE_MAX_TEXT = 1500;

/**
 * Whether a page a shop served with a 200 is one it shows instead of the
 * product: "system maintenance", or a bot wall's challenge (#1896, design
 * 384). Such a page is a refusal, and the proxy may get the real one.
 *
 * **All three must hold**, because a page wrongly called one costs a proxy
 * credit and is not read: it declares no product, it has little text, and
 * it says something only such a page says. A client-rendered shell passes
 * the first two and not the third, so it is still the page.
 *
 * A name is not a declaration: a holding page has a `<title>`, which the
 * Open Graph rung reads as one.
 */
export function isHoldingPage(url: URL, html: string): boolean {
  const text = readableText(readPage(html).text.join(" ")).toLowerCase();
  return (
    text.length <= HOLDING_PAGE_MAX_TEXT &&
    holdingPhrases().some((phrase) => text.includes(phrase)) &&
    jsonLdExtractor.extract(url, html) === undefined &&
    shopifyExtractor.extract(url, html) === undefined
  );
}

/**
 * What holding and challenge pages say, in lower case. Whole phrases: a
 * product can be "low maintenance", and is never "down for maintenance".
 * "Enable JavaScript" alone is absent on purpose, since every
 * client-rendered shop says it.
 *
 * Built on call, so its mutants are not static (design 283).
 */
export function holdingPhrases(): readonly string[] {
  return [
    "system maintenance",
    "scheduled maintenance",
    "under maintenance",
    "undergoing maintenance",
    "down for maintenance",
    "access denied",
    "access to this page has been denied",
    "you have been blocked",
    "unusual traffic",
    "verify you are human",
    "are you a human",
    "not a robot",
    "pardon our interruption",
    "javascript and cookies to continue",
  ];
}
