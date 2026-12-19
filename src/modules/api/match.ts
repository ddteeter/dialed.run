/**
 * The operation a path and method name, and its parameters. Each row's
 * `path` is a `URLPattern` pathname, compiled as the row is built and
 * matched whole: `/v1/meta/` is not `/v1/meta`.
 */
import type { Method, Operation, RawQuery } from "./operations";

/**
 * What a path and method name: a row and its path's parameters; or, for a
 * path some row has under none of the method's, the methods its rows
 * answer; or nothing.
 */
export type Match =
  | {
      readonly found: "row";
      readonly operation: Operation;
      readonly params: Readonly<Record<string, string>>;
    }
  | { readonly found: "method"; readonly allow: readonly Method[] }
  | { readonly found: "none" };

/**
The path's parameters a match carries, leaving out an optional one it does not.
*/
function paramsOf(found: URLPatternResult): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [name, value] of Object.entries(found.pathname.groups)) {
    if (value !== undefined) params[name] = value;
  }
  return params;
}

/**
 * The row `method` and `pathname` name: matched on the path first, then
 * the method (design 370 §A2), so a path no row has is not found and a
 * known path under another method is told which methods it takes.
 */
export function matchOperation(
  pathname: string,
  method: string,
  operations: readonly Operation[],
): Match {
  const allow = new Set<Method>();
  for (const operation of operations) {
    const found = operation.pattern.exec({ pathname });
    if (found === null) continue;
    if (operation.method === method) {
      return { found: "row", operation, params: paramsOf(found) };
    }
    allow.add(operation.method);
  }
  return allow.size === 0
    ? { found: "none" }
    : { found: "method", allow: [...allow] };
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
