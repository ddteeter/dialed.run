/**
 * The operation a path names, and its parameters. Each row's `path` is a
 * `URLPattern` pathname, matched whole: `/v1/meta/` is not `/v1/meta`.
 */
import type { Operation, RawQuery } from "./operations";

export interface Matched {
  readonly operation: Operation;
  readonly params: Readonly<Record<string, string>>;
}

export function matchOperation(
  pathname: string,
  operations: readonly Operation[],
): Matched | undefined {
  for (const operation of operations) {
    const found = new URLPattern({ pathname: operation.path }).exec({
      pathname,
    });
    if (found !== null) {
      const params: Record<string, string> = {};
      for (const [name, value] of Object.entries(found.pathname.groups)) {
        if (value !== undefined) params[name] = value;
      }
      return { operation, params };
    }
  }
  return undefined;
}

/**
 * A query string as the rows' schemas read it: a parameter given once is
 * its value, one given more than once is every value, in order.
 */
export function rawQueryOf(search: URLSearchParams): RawQuery {
  // A Map, not an object: a parameter named `constructor` or `__proto__`
  // is a caller's word, never a property the object already has.
  // A repeat is pushed onto its name's array, never copied: a name
  // repeated n times costs n, not n² (second-model review, PR 2).
  const query = new Map<string, string | string[]>();
  for (const [name, value] of search) {
    const seen = query.get(name);
    if (seen === undefined) query.set(name, value);
    else if (typeof seen === "string") query.set(name, [seen, value]);
    else seen.push(value);
  }
  return Object.fromEntries(query);
}
