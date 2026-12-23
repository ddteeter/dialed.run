/**
 * Which Mutation shards a PR runs (design 259). One shard per entry of
 * `stryker.conf.json`'s `mutate` array; a PR keeps the ones its diff can
 * affect, and a push to `main` keeps them all.
 *
 * The changes are the PR's own diff (design 360). A shard is kept when
 * (a) a changed file is in its scope; (b) a changed test is one main's
 * report for the shard lists as covering or killing a mutant; (c) the
 * shard has a static mutant and a changed test imports one of its files,
 * through any chain; (d) a changed test its report does not know imports
 * one of its files; or (e) a changed file outside every scope is
 * imported, through any chain, by a file in its scope. (f) A changed file
 * that is not code and that a string literal names counts as a change to
 * the file that names it. (a) and (b) are what the shard's `--incremental`
 * run re-tests; (c) is the module-load code per-test coverage cannot
 * place; (d) is a test newer than the report; (e) is the import a report
 * cannot see. A shard with no report to read is kept. Every shard is kept
 * when the diff touches what every shard runs on, or when the graph
 * cannot answer.
 *
 * Pure: the changed files, the import graph, the reports' coverage and
 * the named paths in, the shards out. The graph and the literals are read
 * in `graph.ts`, the coverage in `coverage.ts`, and the CLI is
 * `scripts/mutation-shards.ts`.
 */
import nodePath from "node:path";

import { filesNaming, type Named } from "./literals";

export interface Shard {
  /**
  The entry as `stryker.conf.json` holds it: what `--mutate` is given.
  */
  readonly mutate: string;
  /**
  The shard's job name after "Mutation score: ", and the required-check
  text a human reads. Not the glob, which runs to 900 characters.
  */
  readonly name: string;
  /**
  The name made safe for an artifact name: `stryker-incremental-<slug>`.
  */
  readonly slug: string;
}

/**
`src/lib/contracts/garments.ts,…` is "lib/contracts/garments (ts)";
`src/ui/**\/*.tsx` is "ui (tsx)". The first path names the entry.
*/
function nameOf(scope: string): string {
  const [positive = ""] = scope.split(",", 1);
  const extension = positive.slice(positive.lastIndexOf(".") + 1);
  const [head = ""] = positive.split("/**", 1);
  const base = head === positive ? head.replace(/\.[^./]+$/u, "") : head;
  return `${base.replace(/^src\//u, "")} (${extension})`;
}

function slugOf(name: string): string {
  return name
    .replaceAll(/[^A-Za-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "")
    .toLowerCase();
}

export function shardsOf(mutate: readonly string[]): Shard[] {
  return mutate.map((entry) => {
    const name = nameOf(entry);
    return { mutate: entry, name, slug: slugOf(name) };
  });
}

/**
Whether `file` is in the entry's scope: a positive path matches it and no
`!` path does.
*/
export function isInScope(shard: Shard, file: string): boolean {
  const paths = shard.mutate.split(",");
  const negated = paths.filter((path) => path.startsWith("!"));
  return (
    paths.some(
      (path) => !path.startsWith("!") && nodePath.matchesGlob(file, path),
    ) && negated.every((path) => !nodePath.matchesGlob(file, path.slice(1)))
  );
}

export interface Graph {
  /**
  Each cruised file's local imports, resolved, type-only ones left out.
  */
  readonly imports: ReadonlyMap<string, readonly string[]>;
  /**
  The files whose imports the graph does not hold in full: a local import
  that did not resolve, an `import(…)` of a computed path, an
  `import.meta.glob` that loads modules rather than reading text.
  */
  readonly unseen: ReadonlySet<string>;
}

export interface Change {
  readonly path: string;
  readonly deleted: boolean;
  /**
  The changed file this one names in a string literal: it counts as
  changed because that file did (f).
  */
  readonly reads?: string;
}

/**
The status letters `git diff --name-status --no-renames` prints.
*/
const STATUS = /^[ACDMTUXB]$/u;

/**
`git diff -z --name-status --no-renames`: a status letter, a NUL, the path
as its bytes are, a NUL. Anything else throws, and the workflow then runs
every shard.
*/
export function parseNameStatus(text: string): Change[] {
  if (text === "") return [];
  if (!text.endsWith("\0")) {
    throw new Error("git diff -z output does not end in NUL");
  }
  const fields = text.slice(0, -1).split("\0");
  const changes: Change[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const status = fields[index] ?? "";
    if (!STATUS.test(status)) {
      throw new Error(`git diff -z status "${status}" is not one git prints`);
    }
    const path = fields[index + 1];
    if (path === undefined) {
      throw new Error(`git diff -z record "${status}" has no path`);
    }
    changes.push({ path, deleted: status === "D" });
  }
  return changes;
}

export type Selection =
  | { readonly kind: "all"; readonly reason: string }
  | {
      readonly kind: "some";
      /**
      Each kept shard's name, with why it was kept.
      */
      readonly kept: ReadonlyMap<string, string>;
    };

/**
What every shard runs on: the toolchain, the test harness and its setup,
the databases the worker tests migrate, the selector and the scripts that
find its reports. A change to
any of them keeps every shard.

Of the workflows, only `mutation.yml` runs Stryker, so only it (and any
local action under `.github/actions/` it could call) is on the list. A
`ci.yml` or `guardrails.yml` edit changes no verdict, and it ran all 48
shards, about 17 runner-hours, until design 376. A test that names a
workflow file still keeps the shards its report lists, as any changed
file's readers do.

`package.json` and the lockfile are not on it (design 400): a dependency
that can change a verdict moves the digest the workflow asks for main's
reports by, and then no report is found and every shard is kept for that.
A linter bump leaves the digest alone, and it ran all 48 shards.
*/
const EVERY_SHARD: readonly RegExp[] = [
  /^\.npmrc$/u,
  /^mise\.toml$/u,
  /^stryker\.conf\.json$/u,
  /^vitest[^/]*\.config[^/]*$/u,
  /^vite\.config\.ts$/u,
  /^tsconfig[^/]*$/u,
  /^wrangler\.jsonc?$/u,
  /^worker-configuration\.d\.ts$/u,
  /^\.github\/workflows\/mutation\.yml$/u,
  /^\.github\/actions\//u,
  /^public\//u,
  /^src\/db\/migrations\//u,
  /^scripts\/mutation-shards(?:\.ts$|\/)/u,
  /^scripts\/main-mutation-(?:reports|runs)\.sh$/u,
];

const TEST = /^test\/.*\.test\.tsx?$/u;
const CRUISED = /^(?:src|test|e2e|scripts)\//u;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/**
Every file reachable from `starts` along `edges`, the starts included.
*/
function reach(
  starts: Iterable<string>,
  edges: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  const seen = new Set(starts);
  const queue = [...seen];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    const nexts = edges.get(file) ?? [];
    for (const next of nexts) {
      if (seen.has(next)) {
        continue;
      }

      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

function importersOf(graph: Graph): Map<string, string[]> {
  const importers = new Map<string, string[]>();
  for (const [file, imports] of graph.imports) {
    for (const imported of imports) {
      const known = importers.get(imported);
      if (known === undefined) importers.set(imported, [file]);
      else known.push(file);
    }
  }
  return importers;
}

/**
What main's report for a shard says about its tests.
*/
export interface ShardCoverage {
  /**
  The test files whose tests cover or kill one of its mutants.
  */
  readonly tests: ReadonlySet<string>;
  /**
  Every test file the report knows: the ones its dry run ran.
  */
  readonly known: ReadonlySet<string>;
  /**
  Whether it has a static mutant: code that runs at module load, which
  per-test coverage cannot place.
  */
  readonly hasStatic: boolean;
}

/**
Each shard's name, with what main's report for it says. A shard missing
from it had no report to read.
*/
export type Coverage = ReadonlyMap<string, ShardCoverage>;

/**
Why every shard runs for this change, or undefined when the graph and the
reports can say which do.
*/
function everyShardBecause(change: Change, graph: Graph): string | undefined {
  const { path } = change;
  if (path.startsWith('"')) return `${path} is a path git quoted`;
  if (EVERY_SHARD.some((pattern) => pattern.test(path))) {
    return `${path} is what every shard runs on`;
  }
  if (TEST.test(path)) return undefined;
  if (path.startsWith("test/")) {
    return `${path} supports the tests, outside the import graph`;
  }
  const isUnread =
    !change.deleted && CRUISED.test(path) && !graph.imports.has(path);
  return isUnread && (path.startsWith("src/") || CODE.test(path))
    ? `${path} is not in the import graph`
    : undefined;
}

type Reason = readonly [Shard, string];

interface Context {
  readonly shards: readonly Shard[];
  readonly graph: Graph;
  readonly coverage: Coverage;
  readonly importers: ReadonlyMap<string, readonly string[]>;
}

/**
Whether a test imports one of the shard's files, through any chain. A
test whose imports the graph cannot see in full may import any of them.
*/
function doesImportInto(test: string, shard: Shard, context: Context): boolean {
  const { graph } = context;
  return (
    graph.unseen.has(test) ||
    [...reach([test], graph.imports)].some((file) => isInScope(shard, file))
  );
}

/**
Why a changed test keeps this shard, or undefined when it does not: (b)
its report lists the test, (c) it has a static mutant and the test reaches
it, (d) its report does not know the test and the test reaches it. A
deleted test keeps every shard with a static mutant.
*/
function whyTestKeeps(
  change: Change,
  shard: Shard,
  context: Context,
): string | undefined {
  const report = context.coverage.get(shard.name);
  const { path } = change;
  if (report === undefined) return undefined;
  if (report.tests.has(path)) return `${path} covers its mutants`;
  if (change.deleted) {
    return report.hasStatic
      ? `${path} was deleted, and it has a static mutant`
      : undefined;
  }
  const isKnown = report.known.has(path);
  if (isKnown && !report.hasStatic) return undefined;
  if (!doesImportInto(path, shard, context)) return undefined;
  return report.hasStatic
    ? `${path} imports its files, and it has a static mutant`
    : `${path} imports its files, and its report does not know it`;
}

function testReasons(change: Change, context: Context): Reason[] {
  return context.shards.flatMap((shard): Reason[] => {
    const why = whyTestKeeps(change, shard, context);
    return why === undefined ? [] : [[shard, why]];
  });
}

/**
(c): the shards with a file that imports this one, through any chain. A
file whose imports are unseen may import it.
*/
function importedBy(
  shards: readonly Shard[],
  graph: Graph,
  importers: ReadonlyMap<string, readonly string[]>,
  path: string,
): Reason[] {
  const dependents = [...reach([path, ...graph.unseen], importers)];
  return dependents.flatMap((file) =>
    shards
      .filter((shard) => isInScope(shard, file))
      .map((shard): Reason => [shard, `${file} imports ${path}`]),
  );
}

function reasonsFor(change: Change, context: Context): Reason[] {
  const { shards, graph, importers } = context;
  const { path, reads } = change;
  const what =
    reads === undefined ? `${path} changed` : `${path} reads ${reads}`;
  const owners = shards
    .filter((shard) => isInScope(shard, path))
    .map((shard): Reason => [shard, what]);
  if (TEST.test(path)) return [...owners, ...testReasons(change, context)];
  if (change.deleted || owners.length > 0) return owners;
  return importedBy(shards, graph, importers, path);
}

/**
(f): each changed file that is not code, followed by the files that name
it in a string literal, as changes of their own.
*/
function withReaders(changes: readonly Change[], named: Named): Change[] {
  return changes.flatMap((change) =>
    CODE.test(change.path)
      ? [change]
      : [
          change,
          ...filesNaming(change.path, named).map((path): Change => ({
            path,
            deleted: false,
            reads: change.path,
          })),
        ],
  );
}

export function selectShards(
  shards: readonly Shard[],
  ownChanges: readonly Change[],
  graph: Graph,
  coverage: Coverage,
  named: Named,
): Selection {
  const changes = withReaders(ownChanges, named);
  for (const change of changes) {
    const reason = everyShardBecause(change, graph);
    if (reason !== undefined) return { kind: "all", reason };
  }
  const kept = new Map<string, string>();
  for (const shard of shards) {
    if (!coverage.has(shard.name)) kept.set(shard.name, "no report to read");
  }
  const context = { shards, graph, coverage, importers: importersOf(graph) };
  for (const change of changes) {
    for (const [shard, why] of reasonsFor(change, context)) {
      if (!kept.has(shard.name)) kept.set(shard.name, why);
    }
  }
  return { kind: "some", kept };
}

export function keptShards(
  shards: readonly Shard[],
  selection: Selection,
): Shard[] {
  return selection.kind === "all"
    ? [...shards]
    : shards.filter((shard) => selection.kept.has(shard.name));
}
