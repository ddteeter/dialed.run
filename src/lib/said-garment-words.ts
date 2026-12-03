/**
 * How the closet's drawn words (a type, a tap-list name) are said where a
 * screen reader would read the marks (owner, 2026-12-03, #1124): "L/S
 * crew" is "long-sleeve crew", not "L slash S crew", and O3's `5" shorts`
 * is "5-inch shorts", not "5 quote shorts". The drawn words, and a stored
 * name, stay as they are. `undefined` when nothing needs saying
 * differently.
 *
 * In `lib`, isomorphic, because O3's tap list reaches it without the
 * closet's barrel (and its schema).
 */
export function saidGarmentWords(drawn: string): string | undefined {
  const said = drawn
    .replaceAll("L/S", "long-sleeve")
    .replaceAll(/(\d)"/g, "$1-inch");
  return said === drawn ? undefined : said;
}
