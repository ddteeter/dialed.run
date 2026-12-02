/**
 * A locale's root: one or two short segments, as `/en`, `/en-us/`,
 * `/en_GB` or `/ca/en/` (a country and a language).
 */
const LOCALE_ROOT = /^(?:\/[a-z]{2}(?:[-_][a-z]{2})?){1,2}\/?$/iu;

/**
 * Whether a fetch landed on a shop's home page rather than a product's
 * (owner, 2026-12-01, on #1420): the path after every redirect is the
 * root, or a locale's root, on whatever host it ended. A shop sends a
 * product it no longer sells there, with a 200 and a page full of other
 * products, so the read is a miss before the model is asked: whatever it
 * found would be some other piece's, or the shop's.
 *
 * The query and fragment do not count: `/?country=US` is the home page.
 */
export function isHomeLanding(finalUrl: string): boolean {
  const { pathname } = new URL(finalUrl);
  return pathname === "/" || LOCALE_ROOT.test(pathname);
}
