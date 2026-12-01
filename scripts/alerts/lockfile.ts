/**
 * Reading `package-lock.json` the way npm resolves it (design 317): which
 * installed copies of a package there are, and which packages depend on
 * each copy with what range. Shared by the alert classifier and
 * `test/architecture/overrides.test.ts`.
 */
import { satisfies } from "semver";
import { z } from "zod";

const rangesSchema = z.record(z.string(), z.string()).optional();

const entrySchema = z.looseObject({
  version: z.string().optional(),
  dependencies: rangesSchema,
  optionalDependencies: rangesSchema,
  peerDependencies: rangesSchema,
});

const lockfileSchema = z.looseObject({
  packages: z.record(z.string(), entrySchema),
});

export type Lockfile = z.infer<typeof lockfileSchema>;

export function parseLockfile(raw: unknown): Lockfile {
  return lockfileSchema.parse(raw);
}

const NODE_MODULES = "node_modules/";

/**
The package an install path holds: "" is the root project.
*/
export function nameAt(path: string): string {
  const at = path.lastIndexOf(NODE_MODULES);
  return at === -1 ? "" : path.slice(at + NODE_MODULES.length);
}

/**
The install path whose `node_modules` holds `path`, "" for a top-level one.
*/
function containerOf(path: string): string {
  const at = path.lastIndexOf(NODE_MODULES);
  return at <= 0 ? "" : path.slice(0, at - 1);
}

/**
 * Where `name` resolves from the package at `from`: its own
 * `node_modules`, then each enclosing one, as Node's lookup walks.
 */
export function resolveFrom(
  lock: Lockfile,
  from: string,
  name: string,
): string | undefined {
  let base = from;
  for (;;) {
    const prefix = base === "" ? "" : `${base}/`;
    const candidate = `${prefix}${NODE_MODULES}${name}`;
    if (Object.hasOwn(lock.packages, candidate)) return candidate;
    if (base === "") return undefined;
    base = containerOf(base);
  }
}

/**
Every installed copy of `name`, by install path.
*/
export function copiesOf(lock: Lockfile, name: string): readonly string[] {
  return Object.keys(lock.packages).filter((path) => nameAt(path) === name);
}

export interface Dependent {
  /**
  The dependent's install path; "" is the root project.
  */
  readonly path: string;
  readonly name: string;
  readonly version: string;
  /**
  The range it declares for the copy, as written in its own manifest.
  */
  readonly range: string;
}

function declaredRange(
  entry: Lockfile["packages"][string],
  name: string,
): string | undefined {
  return (
    entry.dependencies?.[name] ??
    entry.optionalDependencies?.[name] ??
    entry.peerDependencies?.[name]
  );
}

/**
Every package whose declared dependency on `nameAt(copy)` resolves to `copy`.
*/
export function dependentsOf(
  lock: Lockfile,
  copy: string,
): readonly Dependent[] {
  const name = nameAt(copy);
  const dependents: Dependent[] = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    const range = declaredRange(entry, name);
    if (range === undefined || resolveFrom(lock, path, name) !== copy) {
      continue;
    }
    dependents.push({
      path,
      name: path === "" ? "package.json" : nameAt(path),
      version: entry.version ?? "",
      range,
    });
  }
  return dependents;
}

/**
Whether `range` takes `version`; a range semver cannot read takes nothing.
*/
export function doesAdmit(range: string, version: string): boolean {
  return satisfies(version, range);
}
