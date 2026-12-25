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
 * the file that names it. (g) A changed file under `test/` that is code and
 * not a test counts as a change to every test that can load it (design
 * 465). (a) and (b) are what the shard's `--incremental`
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
import { reachBy, reversed } from "../lib/reach";
import { doesGlobMatch, filesNaming, type Named } from "./literals";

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
    paths.some((path) => !path.startsWith("!") && doesGlobMatch(file, path)) &&
    negated.every((path) => !doesGlobMatch(file, path.slice(1)))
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
  /**
  The files an unseen file loads by glob, when its globs say which. An
  unseen file missing from this may load any file.
  */
  readonly globbed: ReadonlyMap<string, readonly string[]>;
}

export interface Change {
  readonly path: string;
  readonly deleted: boolean;
  /**
  The changed file this one names in a string literal: it counts as
  changed because that file did (f).
  */
  readonly reads?: string;
  /**
  The changed test helper this test can load: it counts as changed because
  the helper did (g).
  */
  readonly loads?: string;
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
find its reports. A change to any of them keeps every shard. What the
selector imports from elsewhere (`PICKER`) is read from the graph.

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

/**
The selector's CLI: every file it imports, through any chain, decides which
shards run.
*/
const PICKER = "scripts/mutation-shards.ts";

/**
What names the files every test runs on, such as vitest's setup files.
*/
const TEST_CONFIG = /^vite(?:st)?[^/]*\.config[^/]*$/u;

const TEST = /^test\/.*\.test\.tsx?$/u;
/**
The acceptance suite's test files. Stryker's run leaves that project out
(design 282), so a changed one keeps no shard.
*/
const HOST = /^acceptance\/hosts\/.*\.host\.ts$/u;
const CRUISED = /^(?:src|test|e2e|scripts)\//u;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;

/**
Every file reachable from `starts` along `edges`, the starts included.
*/
function reach(
  starts: Iterable<string>,
  edges: ReadonlyMap<string, readonly string[]>,
): Set<string> {
  return reachBy(starts, (file) => edges.get(file) ?? []);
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
Whether a file is run by the test runner itself, so nothing loads it.
*/
function isRunFile(path: string): boolean {
  return TEST.test(path) || HOST.test(path);
}

/**
Whether a changed file helps the tests and is not one: a helper, a setup
file, a fixture, or the acceptance suite's code, which tests load too. The
part of that code a shard mutates is the shard's own.
*/
function isSupport(path: string, shards: readonly Shard[]): boolean {
  return (
    !isRunFile(path) &&
    (path.startsWith("test/") ||
      (path.startsWith("acceptance/") &&
        CODE.test(path) &&
        shards.every((shard) => !isInScope(shard, path))))
  );
}

/**
 * Every file that can load this one, through any chain: by an import, by a
 * glob, or by a path a literal names, as a config names its setup files, a
 * test spawns a script and a test reads a folder's text. A file whose
 * imports nothing can show may load it, and so may what loads that.
 */
function loadersOf(path: string, context: LoadContext): Set<string> {
  const { graph, loaders, named } = context;
  const unplaced = [...graph.unseen].filter((file) =>
    isUnreadable(file, graph),
  );
  return reachBy([path, ...unplaced], (file) => {
    // A test's own readers scan its text: what they check of it is not a
    // mutant's result, and a changed test does not ask them either. The
    // config names every host, and would answer for all they load.
    const namers = isRunFile(file) ? [] : filesNaming(file, named);
    return [...(loaders.get(file) ?? []), ...namers];
  });
}

/**
Why a changed support file keeps every shard, or undefined when the graph
can say which tests load it (g).
*/
function whyUnplaced(change: Change, context: Context): string | undefined {
  const { path } = change;
  if (!CODE.test(path)) return `${path} supports the tests, and is not code`;
  if (change.deleted) {
    return `${path} was deleted, so the graph cannot say what loaded it`;
  }
  const loaders = [...loadersOf(path, context)];
  const config = loaders.find((file) => TEST_CONFIG.test(file));
  if (config !== undefined) return `${config} loads ${path}`;
  // Something loads each support file, and when the graph cannot say what
  // for one, it cannot for what that one imports.
  const root = loaders.find(
    (file) =>
      CODE.test(file) &&
      isSupport(file, context.shards) &&
      !context.loaders.has(file),
  );
  if (root === undefined) return undefined;
  const what = root === path ? path : `${root}, which loads ${path},`;
  return `${what} supports the tests, and nothing in the graph imports it`;
}

/**
Why every shard runs for this change, or undefined when the graph and the
reports can say which do.
*/
function everyShardBecause(
  change: Change,
  context: Context,
): string | undefined {
  const { path } = change;
  const { graph } = context;
  if (path.startsWith('"')) return `${path} is a path git quoted`;
  if (
    EVERY_SHARD.some((pattern) => pattern.test(path)) ||
    reach([PICKER], graph.imports).has(path)
  ) {
    return `${path} is what every shard runs on`;
  }
  if (TEST.test(path)) return undefined;
  if (isSupport(path, context.shards)) return whyUnplaced(change, context);
  const isUnread =
    !change.deleted && CRUISED.test(path) && !graph.imports.has(path);
  return isUnread && (path.startsWith("src/") || CODE.test(path))
    ? `${path} is not in the import graph`
    : undefined;
}

type Reason = readonly [Shard, string];

interface LoadContext {
  readonly graph: Graph;
  /**
  Each file, with the files that import it or load it by glob.
  */
  readonly loaders: ReadonlyMap<string, readonly string[]>;
  readonly named: Named;
}

interface Context extends LoadContext {
  readonly shards: readonly Shard[];
  readonly coverage: Coverage;
  readonly importers: ReadonlyMap<string, readonly string[]>;
  /**
  What each test asked about so far loads: a test is asked once a shard.
  */
  readonly reached: Map<string, readonly string[]>;
}

/**
Whether nothing shows what a file loads.
*/
function isUnreadable(file: string, graph: Graph): boolean {
  return graph.unseen.has(file) && !graph.globbed.has(file);
}

/**
Every file a test loads, through any chain of imports and globs.
*/
function loadedBy(test: string, graph: Graph): string[] {
  return [
    ...reachBy([test], (file) => [
      ...(graph.imports.get(file) ?? []),
      ...(graph.globbed.get(file) ?? []),
    ]),
  ];
}

/**
Whether a test imports one of the shard's files, through any chain. A
test whose imports nothing can read may import any of them, and so may one
that loads such a file. One that loads by glob reaches what its globs match.
*/
function doesImportInto(test: string, shard: Shard, context: Context): boolean {
  const { graph, reached } = context;
  const loaded = reached.get(test) ?? loadedBy(test, graph);
  reached.set(test, loaded);
  return loaded.some(
    (file) => isUnreadable(file, graph) || isInScope(shard, file),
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
  const { path, loads } = change;
  if (report === undefined) return undefined;
  const test = loads === undefined ? path : `${path}, which can load ${loads},`;
  if (report.tests.has(path)) return `${test} covers its mutants`;
  if (change.deleted) {
    return report.hasStatic
      ? `${path} was deleted, and it has a static mutant`
      : undefined;
  }
  const isKnown = report.known.has(path);
  if (isKnown && !report.hasStatic) return undefined;
  if (!doesImportInto(path, shard, context)) return undefined;
  return report.hasStatic
    ? `${test} imports its files, and it has a static mutant`
    : `${test} imports its files, and its report does not know it`;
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
    ownersOf(shards, file, `${file} imports ${path}`),
  );
}

/**
The shards whose scope holds this file, each with the reason it is kept.
*/
function ownersOf(
  shards: readonly Shard[],
  file: string,
  why: string,
): Reason[] {
  return shards
    .filter((shard) => isInScope(shard, file))
    .map((shard): Reason => [shard, why]);
}

/**
(g): the shards of every test that can load a changed helper, or other code
outside `src/` that no shard mutates (a script, a lint rule, a design token), asked of each
as a changed test, and of every scope file that can.
*/
function helperReasons(helper: string, context: Context): Reason[] {
  return [...loadersOf(helper, context)].flatMap((path) =>
    TEST.test(path)
      ? testReasons({ path, deleted: false, loads: helper }, context)
      : ownersOf(context.shards, path, `${path} can load ${helper}`),
  );
}

function reasonsFor(change: Change, context: Context): Reason[] {
  const { shards, graph, importers } = context;
  const { path, reads } = change;
  if (isSupport(path, shards)) return helperReasons(path, context);
  const what =
    reads === undefined ? `${path} changed` : `${path} reads ${reads}`;
  const owners = ownersOf(shards, path, what);
  if (TEST.test(path)) return [...owners, ...testReasons(change, context)];
  if (change.deleted || owners.length > 0) return owners;
  const imported = importedBy(shards, graph, importers, path);
  // Code of `src/` that no shard mutates (a route, the schema) is loaded by
  // most tests: asking them would keep nearly every shard for each change.
  return path.startsWith("src/") || !CODE.test(path)
    ? imported
    : [...imported, ...helperReasons(path, context)];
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

function loadContext(graph: Graph, named: Named): LoadContext {
  return {
    graph,
    loaders: reversed([...graph.imports, ...graph.globbed]),
    named,
  };
}

/**
One line for each changed support file the selector placed: how many tests
it was asked of. A helper that kept no shard would otherwise leave no trace
in the job's log.
*/
export function describeHelpers(
  shards: readonly Shard[],
  changes: readonly Change[],
  graph: Graph,
  named: Named,
): string[] {
  const context = loadContext(graph, named);
  return changes
    .filter(({ path }) => isSupport(path, shards))
    .map(({ path }) => {
      const tests = [...loadersOf(path, context)].filter((file) =>
        TEST.test(file),
      );
      return `${path}: ${String(tests.length)} tests can load it.`;
    });
}

export function selectShards(
  shards: readonly Shard[],
  ownChanges: readonly Change[],
  graph: Graph,
  coverage: Coverage,
  named: Named,
): Selection {
  const changes = withReaders(ownChanges, named);
  const context = {
    shards,
    coverage,
    importers: reversed(graph.imports),
    reached: new Map<string, readonly string[]>(),
    ...loadContext(graph, named),
  };
  for (const change of changes) {
    const reason = everyShardBecause(change, context);
    if (reason !== undefined) return { kind: "all", reason };
  }
  const kept = new Map<string, string>();
  for (const shard of shards) {
    if (!coverage.has(shard.name)) kept.set(shard.name, "no report to read");
  }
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
