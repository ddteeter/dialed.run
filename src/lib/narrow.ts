/**
 * Narrowing that checks, for the places a type assertion used to claim
 * (#1527: `consistent-type-assertions` is "never" in `src/`). Each answers
 * from the value at run time, so its type is earned rather than asserted.
 */

/**
 * Whether `value` is one of `list`'s members: what `.includes` cannot say
 * of a `string` against a list of literals without widening the list.
 */
export function isOneOf<const T extends string>(
  list: readonly T[],
  value: string,
): value is T {
  return list.some((member) => member === value);
}

/**
 * A record's keys, in their order, typed as its keys: `for…in` is the one
 * loop TypeScript types that way. For the object literals it is given,
 * which inherit no enumerable key, they are its own keys.
 */
export function keysOf<T extends object>(
  record: T,
): Extract<keyof T, string>[] {
  const keys: Extract<keyof T, string>[] = [];
  for (const key in record) keys.push(key);
  return keys;
}

/**
 * A list of strings as the non-empty tuple `z.enum` and drizzle's `text`
 * enum ask for, or a throw at module load when it is empty: every caller
 * passes a list derived from a constant, so an empty one is a broken
 * constant.
 */
export function nonEmpty<T extends string>(list: readonly T[]): [T, ...T[]] {
  const [first, ...rest] = list;
  if (first === undefined) throw new Error("expected a list of at least one");
  return [first, ...rest];
}
