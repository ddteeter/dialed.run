/**
 * A count with its noun, the singular for one: "1 piece", "3 pieces",
 * "0 reports" (owner, 2026-11-30, #1348; R46's "singular for one"). The
 * caller names both forms, so a noun whose plural is not its singular
 * plus "s" ("Following", "match") says itself.
 *
 * The one helper for every count the app writes: the Desk's, the feed's,
 * the emails' and the spoken durations'. In `lib` because all of them say
 * a count, and none may reach into another's module.
 * `test/architecture/counted-plurals.node.test.ts` fails a count written
 * with a fixed plural instead.
 */
export function counted(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
