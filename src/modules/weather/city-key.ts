/**
 * How a city's name is written to be matched (#967, design 343): by the
 * load (`scripts/load-cities.ts`) for every name a city has, and by Find
 * for what a runner typed, so the two always agree. In a file of its own
 * so the load script can import it without the Worker's bindings.
 */

/**
 * A name as a key: lower case, without accents, and with every run of
 * anything but letters and digits as one space, so "Sant Julià de Lòria",
 * "sant julia de loria" and "Sant-Julia de  Loria" are one key, and
 * "St. Louis" is "st louis".
 */
export function cityKey(name: string): string {
  return name
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Whether a key is in Latin script (with digits): which of a city's
 * alternate names the load keeps (owner, 2026-12-06).
 */
export function isLatinKey(key: string): boolean {
  return /^[\p{Script=Latin}\p{N} ]+$/u.test(key);
}
