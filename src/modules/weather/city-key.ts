/**
 * Which of a city's names the load keeps (#967, design 343). In a file of
 * its own so the load script (`scripts/load-cities.ts`) can import it
 * without the Worker's bindings. A name's key, written by the load for
 * every name a city has and by Find for what a runner typed, is
 * `normalizeIdentity`'s (`lib/normalize.ts`), as products' are.
 */

/**
 * Whether a key is in Latin script (with digits): which of a city's
 * alternate names the load keeps (owner, 2026-12-06).
 */
export function isLatinKey(key: string): boolean {
  return /^[\p{Script=Latin}\p{N} ]+$/u.test(key);
}
