/**
 * `package.json`'s `overrides`, read for `test/architecture/overrides.node.test.ts`
 * (design 317). An override forced past a parent's pin outlives the pin
 * silently: nothing fails when the parent's own range catches up, so the
 * override keeps forcing a version nobody chose any more.
 */
import { valid } from "semver";
import { z } from "zod";

import { copiesOf, dependentsOf, doesAdmit } from "./lockfile";
import type { Lockfile } from "./lockfile";

/**
npm's own key for "the package this object is nested under".
*/
const SELF = ".";

interface Overrides {
  readonly [name: string]: string | Overrides;
}

const overridesSchema: z.ZodType<Overrides> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), overridesSchema])),
);

export function parseOverrides(raw: unknown): Overrides {
  return overridesSchema.parse(raw ?? {});
}

export interface Override {
  /**
  The packages it is nested under, outermost first, then the one it forces.
  */
  readonly path: readonly string[];
  readonly value: string;
}

/**
Every override, flattened: `{ a: { b: "1.0.0" } }` is `a › b`.
*/
export function flattenOverrides(
  overrides: Overrides,
  outer: readonly string[] = [],
): Override[] {
  const flat: Override[] = [];
  for (const [name, value] of Object.entries(overrides)) {
    if (typeof value !== "string") {
      flat.push(...flattenOverrides(value, [...outer, name]));
    } else if (name === SELF) {
      flat.push({ path: outer, value });
    } else {
      flat.push({ path: [...outer, name], value });
    }
  }
  return flat;
}

/**
How docs/dependencies.md §Overrides names one: `` `a` › `b` ``.
*/
export function labelOf(override: Override): string {
  return override.path.map((name) => `\`${name}\``).join(" › ");
}

/**
The names of the packages an install path sits inside, outermost first.
*/
function chainOf(path: string): string[] {
  return path
    .split("node_modules/")
    .map((part) => part.replace(/\/$/, ""))
    .filter((part) => part !== "");
}

function isWithin(path: string, outer: readonly string[]): boolean {
  const chain = chainOf(path);
  let at = 0;
  for (const name of chain) {
    if (name === outer[at]) at += 1;
  }
  return at === outer.length;
}

/**
 * Why an override pinned to an exact version is no longer needed, or
 * `undefined` while some dependent in its scope still refuses that
 * version. An override to a range or a `$` reference is not a pin past a
 * parent, so it is never stale here.
 */
export function staleness(
  override: Override,
  lock: Lockfile,
): string | undefined {
  const target = override.path.at(-1);
  if (target === undefined || valid(override.value) === null) return;
  const outer = override.path.slice(0, -1);
  const dependents = copiesOf(lock, target)
    .flatMap((copy) => dependentsOf(lock, copy))
    .filter((dependent) => isWithin(dependent.path, outer));
  if (dependents.length === 0) {
    return `${labelOf(override)} forces ${override.value}, but nothing installed depends on it`;
  }
  if (
    dependents.every((dependent) => doesAdmit(dependent.range, override.value))
  ) {
    return `${labelOf(override)} forces ${override.value}, which every dependent's own range now takes: remove it`;
  }
  return undefined;
}

/**
The labels a section's bullets name: each bullet starts with one.
*/
export function documentedLabels(section: string): string[] {
  return Array.from(
    section.matchAll(/^- ((?:`[^`]+`(?: › )?)+):/gm),
    (match) => match[1] ?? "",
  );
}
