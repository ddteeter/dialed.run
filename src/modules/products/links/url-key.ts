/**
 * One page, however it was pasted (design 364 §2): the link in lower case,
 * with its scheme, a leading `www.`, its query, its fragment and one
 * trailing slash taken off. `?variant=…` and `#reviews` open the same
 * product page, and a shop's paths do not tell products apart by case.
 *
 * **String steps, not `URL`**, because the migration that backfilled
 * `product_links` computes the same key in SQL, and keeping to steps SQLite
 * can take too keeps the two the same (a test runs both over the same links).
 * That is also why only ASCII letters are lowered: SQLite's `lower()`
 * leaves every other letter as it is.
 */
export function urlKey(url: string): string {
  const lower = url.replaceAll(/[A-Z]/gu, (letter) => letter.toLowerCase());
  const page = lower.slice(0, firstOf(lower, ["?", "#"]));
  const host = page.replace(/^https?:\/\//u, "").replace(/^www\./u, "");
  return host.endsWith("/") ? host.slice(0, -1) : host;
}

/**
Where the first of `marks` is, or the end when none is there.
*/
function firstOf(text: string, marks: readonly string[]): number {
  const at = marks
    .map((mark) => text.indexOf(mark))
    .filter((index) => index !== -1);
  return Math.min(text.length, ...at);
}
