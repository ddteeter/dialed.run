# Design: 360 a PR runs only the Mutation shards its own diff can change (`shard-skip`)

## Problem

Mutation is most of a PR's runner time (#1665). The shard selector
(design 259) already keeps only the shards a diff can affect, but three
things make PRs run shards their changes cannot touch:

1. **Main's drift.** The changes it reads are the PR's own diff plus
   what main changed after the commit its reports measured. #1657
   changed only docs and ran all 49 shards for 882 job-minutes, because
   main had changed `test/auth/background.ts`. Main's own push run
   measures those changes anyway.
2. **Docs.** A docs-only PR still ran the shards that had no report to
   read.
3. **Static mutants.** Stryker re-runs a shard's static mutants whenever
   any test changes. #1662 changed only tests and was seeded. Its
   `lib/contracts/garments` shard reused 152 of 181 results and re-ran
   the other 29, all static, for 1h52m (run 47690364912).

The owner moved #1665's coverage-based skip into wave 28 (2026-12-07):
skip on Stryker's own record, run everything when in doubt, backtest
the rule before it goes live, and keep main as the backstop.

## The rule

On a PR, the changes are the PR's own diff (`origin/<base>...HEAD`)
and nothing else. A push to main runs every shard, as it does today.

**Docs first.** No shard runs when the diff is not empty and every
changed path:

1. is under `docs/`, or is a `*.md` outside `src/` and `test/`;
2. is imported by no file in the selector's import graph. That graph is
   dependency-cruiser's, and it resolves `?raw` imports;
3. is named by no string literal in a file under `src`, `test`, `e2e`
   or `scripts`: not as the path, as a folder above it, or as a glob
   that matches it. Literals are read from the TypeScript AST, because
   comments cite docs everywhere. A bare word with no `/`, such as the
   label `"docs"`, is not a path. Neither is a fragment of glob syntax
   alone, such as the `"**/"` a glob is built from.

`design/` is not in this rule. It is a read-only archive, but the ui
token and contrast tests read `design/tokens.js`, `motion.js` and
`*.dc.html`, and those tests cover `src/ui` mutants.

**Every shard runs** when a change is any of these, as today:

- the toolchain: the lockfile, `package.json`, the vitest, vite, Stryker
  and TypeScript configs, the workflows, `wrangler.jsonc`, the
  migrations, or the selector itself;
- a file under `test/` that is not a test: a helper, a fixture, a setup
  file;
- code outside the import graph, or a path git quoted.

**Otherwise a shard runs when:**

- (a) a changed file is in its scope;
- (b) a changed test is one its seed report lists in a mutant's
  `coveredBy` or `killedBy`;
- (c) its seed report has a static mutant, and a changed test imports
  one of its files through any chain. A test whose imports the graph
  cannot see in full counts as importing every file. A deleted test
  counts for every shard with a static mutant;
- (d) a changed test that no seed report lists (new, or added on main
  after the report) imports one of its files through any chain;
- (e) a changed file outside every scope is imported by a file in its
  scope, through any chain;
- (f) a changed file that is not code, and that a string literal in
  another file names, counts as a change to that file: (a) to (e) are
  asked of it. A path in a `watch.ignored` list is not counted, because
  the file leaves it alone (#2252);
- (g) it has no seed report to read.

The `scopes` job emits the shards left. An empty list skips the
matrix, and the required `Mutation` job counts `skipped` as a pass, as
it already does.

**Main runs at most 24 shards at once** (owner, 2026-12-07). Its cold
run takes the account's 40 runners for hours, and PR jobs, lint
included, queue behind it. A PR is not capped. On the two full main
runs before the cap, 24 at once moves the run from about 3h35 to 4h.

## Why it is safe

A skip must not hide a survivor that a full run would find (owner,
2026-12-06). A mutant's result can change only if its code changes, a
test that runs against it changes, or something either one reads
changes.

- Its own code is (a).
- A test that runs against it is in its `coveredBy`: Stryker records
  that per test, at runtime. The test that killed it is in `killedBy`.
  That is (b), and it is the same record `--incremental` re-tests from.
  The seed report is main's, and a test main added after it is in no
  report, so (d) falls back to the import graph for that test.
- **A static mutant** runs at module load, so per-test coverage cannot
  place it. Its `coveredBy` in main's reports lists some tests, not
  every test that loads the module: of `garments`' 140 static mutants,
  137 were killed, and their `coveredBy` held 1 to 434 tests. The 3
  that timed out had no `killedBy`. A test that loads the module can
  still change their result, so (c) keeps the shard for any test that
  imports one of its files. That is the owner's rule.
- Something code reads: an import is (e), a test-support file runs
  every shard, and a file read through a path a literal names is (f).

What the PR skips, main's push run measures right after the merge.

**The gaps.**

- A path assembled at runtime from pieces (`path.join("docs", name)`,
  a bare `"docs"` passed to `readdirSync`, a glob put together from
  fragments) is not seen. No file does that today.
- A test that reaches code without importing it, through the worker's
  `SELF.fetch`, is seen by (b) once a report lists it, but not by (c)
  or (d). No test does that today. `test/apply-migrations.ts` imports
  `cloudflare:test`, and it is a setup file, so every shard runs when it
  changes.

If one of these is added and a PR then hides a survivor, main's run
reports it right after the merge and opens "Mutation is red on main".

## The backtest

The backtest stands in for the week in shadow mode (owner,
2026-12-07). It uses main's push runs, which run every shard cold and
upload every shard's report (kept for 7 days).

For each pair of consecutive main runs A and B, both with reports:

1. The change is `git diff A B`, and the seed is A's reports. The graph
   and the literals are read at B.
2. The rule decides which shards B's PR would have skipped.
3. For each skipped shard, it compares A's report with B's: the score,
   and each mutant's status, keyed by file, place, mutator and
   replacement.

A miss is a skipped shard whose score or any mutant's detection
changed (detected is Killed or Timeout, undetected is Survived or
NoCoverage). A mutant that flipped between Killed and Timeout is
counted apart, as cold-run noise. The same count is taken in the shards
whose files nothing changed, to show its baseline. Skipping goes live
only with zero misses. If there are misses, the lane stops and tells
the coordinator before changing the rule.

The saving is measured on the PR runs in the same window. For each,
the rule is asked of the PR's own diff with the seed it used, and the
job-minutes of the shards it ran that the rule would have skipped are
summed.

The backtest is a one-off script, not part of the repo. Its method
and its results go in the PR body.

## Approach

- `scripts/mutation-shards/select.ts`: rules (c), (d) and (f). The
  every-shard list and (a), (b), (e) and (g) are unchanged.
- `scripts/mutation-shards/coverage.ts`: each shard's report also says
  whether it has a static mutant and which test files it knows.
- `scripts/mutation-shards/graph.ts`: the string literals of each file,
  by file. An `import.meta.glob` whose patterns all end in an extension
  code does not have (`e2e/transcripts/**/*.txt`) no longer marks its
  file as hiding imports: it matches data, never a module. Before this,
  `test/architecture/voiceover-script-transcripts.test.ts` counted as
  importing every file, and with (c) and (f) every transcript snapshot
  change kept every shard with a static mutant.
- `scripts/mutation-shards/docs.ts`: the docs rule, which also names
  what a literal points at, for (f).
- `scripts/mutation-shards.ts`: `--docs-only <changes>` prints `true` or
  `false`.
- `.github/workflows/mutation.yml`: the `scopes` job asks the docs
  question first, then chooses from the PR's own diff. It no longer adds
  main's changes since its reports. The `mutate` matrix takes
  `max-parallel` 24 on a push to main, 256 (GitHub's matrix limit) on a
  PR. Under the owner's grant for #1665.

## Contract touches

None. It changes CI only: no schema, routes, bindings or screens.

## Test plan

`test/scripts/mutation-shards.node.test.ts`, on a hand-built graph,
coverage and literals:

- docs: a plain doc skips; `docs/legal/terms.md` runs (a `?raw` edge);
  `docs/deployment.md` runs (a test literal); `design/tokens.js` runs; a
  doc and a src file together run; an empty diff runs. One case per kind
  of literal: a folder, a glob, `../` and `?raw`.
- the graph: a glob of data files hides no import; one with a code
  pattern, or a pattern it cannot read, still does.
- (c): a test that imports a static shard's file keeps it; the same test
  does not keep the shard without a static mutant; a test the graph
  cannot see keeps every static shard; a deleted test keeps every static
  shard.
- (d): a test no report lists keeps the shards its imports reach, and
  no others.
- (f): a doc a test names counts as that test; a doc a scope file names
  keeps that shard.

There is one run on this repository: a design doc skips, and the legal
texts don't. `test/architecture/workflow-floor.test.ts` pins that the
workflow asks the docs question first, on the PR's own diff, and that
it no longer reads the commit main's reports measured. actionlint and
zizmor pass on the workflow.

## Issues

- Addresses #1665, part 1 (the docs-only skip and the coverage-based
  skip). The lockfile question (part 2) and the static mutants
  themselves (part 3: #1341, #570, #905) stay open.

## Open questions

None.
