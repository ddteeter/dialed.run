import type { ExpectStatic } from "vitest";

import type { Driver, Runner, WorldPort } from "./ports";

export type Surface = Driver["surface"];

export interface SpecContext {
  readonly runner: Runner;
  /**
  Another runner (a follower, a stranger): the only way to get one.
  */
  readonly newRunner: () => Promise<Runner>;
  readonly world: WorldPort;
  readonly expect: ExpectStatic;
}

/**
 * One behaviour, stated once. Built by `spec()` and nothing else: the
 * registry tells a spec from anything else a module exports by its class.
 */
export class Spec {
  readonly title: string;
  readonly surfaces: readonly Surface[];
  readonly body: (context: SpecContext) => Promise<void>;

  constructor(
    title: string,
    surfaces: readonly Surface[],
    body: (context: SpecContext) => Promise<void>,
  ) {
    this.title = title;
    this.surfaces = surfaces;
    this.body = body;
  }
}

/**
 * A spec, as a spec file's default export. It registers nothing by
 * itself: each host reads the spec files' defaults through `registryOf`
 * and wraps the ones `specsFor` its surface in its own `test()`.
 */
export function spec(
  title: string,
  options: Readonly<{ surfaces: readonly [Surface, ...Surface[]] }>,
  body: (context: SpecContext) => Promise<void>,
): Spec {
  return new Spec(title, options.surfaces, body);
}

/**
 * The registry: every spec file's default export, by its path. A file
 * whose default is not a spec, and two specs with one title, are refused
 * here, before any host names a test after them.
 */
export function registryOf(
  defaults: Readonly<Record<string, unknown>>,
): readonly Spec[] {
  const pathByTitle = new Map<string, string>();
  return Object.entries(defaults).map(([path, value]) => {
    if (!(value instanceof Spec)) {
      throw new TypeError(`${path} has no spec as its default export`);
    }
    const earlier = pathByTitle.get(value.title);
    if (earlier !== undefined) {
      throw new Error(
        `two specs are titled "${value.title}": ${earlier} and ${path}`,
      );
    }
    pathByTitle.set(value.title, path);
    return value;
  });
}

/**
The specs tagged for a surface.
*/
export function specsFor(
  registry: readonly Spec[],
  surface: Surface,
): readonly Spec[] {
  return registry.filter((each) => each.surfaces.includes(surface));
}

/**
 * One spec against one driver: a fresh runner for the spec, and
 * `newRunner` for any other it asks for. Every host runs a spec through
 * this, inside its own `test()`, with its own `expect`.
 */
export async function runSpec(
  each: Spec,
  driver: Pick<Driver, "newRunner" | "world">,
  expect: ExpectStatic,
): Promise<void> {
  const runner = await driver.newRunner(each.title);
  await each.body({
    runner,
    newRunner: () => driver.newRunner(each.title),
    world: driver.world,
    expect,
  });
}
