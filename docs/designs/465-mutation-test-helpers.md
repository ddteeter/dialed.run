# Design: 465 a changed test helper runs the shards of the tests that load it (`mutation-test-helpers`)

> Wave 35. #2297 and #2253, the same ask from two lanes. Amends design 360's
> "every shard runs" list, which amends design 259.

## Problem

The Mutation shard picker ran every shard when a changed file under `test/`
was not a test. Four lines in `test/scripts/ios-machine.ts`, which only the
tests of the iOS shell scripts import, ran all 48 shards of the website's
mutants (#2239), and so did `test/lib/copy-rules.ts` on the iPhone's sign-in
branch.

## The rule

**(g) A changed file under `test/` that is code and not a test counts as a
change to every test that can load it.** Rules (b) to (d) of design 360 are then
asked of each of those tests, as if it had changed. A shard also stays when a
file in its own scope can load the helper.

The same goes for code under `acceptance/` that no shard mutates: tests load the
suite's drivers and specs, and a change to one kept no shard before. A host
(`*.host.ts`) keeps none, because Stryker's run leaves that project out (design
282).

And for code outside `src/` that no shard mutates and a test loads: a lint rule, a
script, a design token. A `lib/nav-types` test reads its table out of
`design/motion.js`, and a change to that file kept no shard before. A file of this
kind that no test loads still keeps none.

A file can load the helper through any chain of these:

- an import, as dependency-cruiser resolves it;
- an `import.meta.glob` of modules, when its patterns are written out and stay
  inside the folders the graph holds: the files they match are what it loads;
- a path a string literal names, from the root or from the file's own folder,
  which is how a test spawns a script and how vitest's config names its setup
  files. The files that name a test or a host are not followed: they read its
  text or run it, and a changed test does not ask them either.

**An unknown case runs what it could change:**

- Every shard, when vitest's config can load the helper: a setup file, or
  anything one imports.
- Every shard, when nothing in the graph imports the helper, or a support file
  that loads it: something does load that file, and the graph cannot say what.
- Every shard, when the helper was deleted, and when a changed file under `test/`
  is not code (a fixture, a config).
- A file whose imports nothing can show counts as loading every helper, and so
  does whatever loads that file. A test that loads such a file also counts as
  importing every shard's files, for (c) and (d). That is an `import(…)` or a
  `require(…)` of a computed path, an import that does not resolve, vitest's
  `importActual`, and a glob with a `base`, with a `..` past its opening, or
  outside the graph's folders.

**ESLint finds its config by itself.** Eleven tests make a `new ESLint(…)` and
name no config, and `eslint.config.js` loads our rules. So a file that makes one
counts as importing the config, and the config's imports are followed. The file
patterns in it are not read as names: they say which rules a file gets.

**A computed path can say enough** (#2315). When an `import(…)` is given a
template that ends in a path written out to a code file's name
(`${at}/design/tokens.js`), what it loads is some file whose path ends so. Every
file the graph holds with that end counts as loaded, two folders' files of one
name alike, and for a `.js` the TypeScript file of that name too. An end that is a
bare extension, a folder, part of a name or has a `..` in it says nothing, and one
that no file in the graph has names a file whose own imports were never read:
each still counts as loading anything. What this cannot see is a file outside the
graph's folders that shares its end with one inside them. Only the iOS design
generator writes such paths today, and each names one file.

## Why it is safe

A helper's text can change a mutant's result only through a test that runs it,
so the question is whether the picker finds every such test. Each way this
repository loads a file is an edge above, and what it cannot read counts as
loading everything. What it cannot find at all is a path put together at runtime
from pieces, which design 360 already names as its gap.

**Two things a PR's Mutation run does not promise**, for a helper or for any
change:

- _A kept shard re-tests little on a helper change._ A PR's shard is seeded from
  main's report. Stryker's incremental run (10.1.1, `incremental-differ.js`)
  reuses a kill, a static mutant's too, while the test that made it is
  unchanged, and it does not look at what that test imports. So a helper that
  stops a test from killing a mutant is not found on the PR.
- _A skipped shard is absent, not passed._ The gate counts only the shards that
  ran, so a shard that is red on main can be skipped on a PR that stays green.
  The picker reads one main run's reports, so a test that began to cover a shard
  since then is not in them either.

**The gap in `src/`.** A changed file of `src/` that no shard mutates (a route,
`src/db`, `src/env`, `src/server.ts`) keeps the shards of the scope files that
import it, as before, and not those of the tests that load it. Nearly every test
loads these, so asking them would keep about 43 shards for each route change, and
by the first point above those shards would re-test almost nothing. #2324
watches it.

Main's run after the merge finds all three. It is not seeded, and it runs every shard.

## What it saves

Asked of each helper on main at 0784e89a1, with the reports of main's run
51730423854 (46 of 48 shards; the two with no report always run):

| helper                                                | shards before | after |
| ----------------------------------------------------- | ------------- | ----- |
| `test/scripts/ios-machine.ts`, `git-env.ts`           | 48            | 0     |
| `test/lib/copy-rules.ts`                              | 48            | 1     |
| `test/ui/axe.ts`                                      | 48            | 14    |
| `test/modules/feed-fixtures.tsx`                      | 48            | 20    |
| `test/feed/helpers.ts` (171 tests)                    | 48            | 42    |
| `test/apply-migrations.ts`, `test/platform/strict-r2` | 48            | 48    |

The first number would be 10 with `scripts/design/ios-contract-files.ts` as it
was: it imported a computed path, so its test counted for every helper. It writes
the ends of its four paths out now, and the graph holds `design/`'s scripts, so it
is seen to load those and nothing else. No file is left whose imports nothing can
show, and a test holds that.

Changed acceptance code kept none before. Its cost now depends on what loads it:
a spec keeps 41 shards while `test/acceptance/operation-coverage.test.ts` runs
under Stryker, and 1 once that check is a host (#2316). A file of types alone,
such as `acceptance/dsl/ports.ts`, keeps every shard, because nothing imports it
at runtime and the picker does not tell that from a file it cannot place.

## Approach

- `scripts/mutation-shards/select.ts`: `loadersOf` follows the edges back from
  the helper, `whyUnplaced` is the every-shard half, and `helperReasons` asks
  the tests it finds. The walk itself is `scripts/lib/reach.ts`, shared with the
  module-direction check. A change to anything the picker imports runs every
  shard, and that is read from the graph: `scripts/diagrams/syntax.ts` was
  missing from the written list.
- `scripts/mutation-shards.ts`: the log has a line for each changed helper, with
  how many tests can load it, so one that keeps no shard leaves a trace.
- `scripts/mutation-shards/graph.ts`: the graph takes in `acceptance/`, whose
  specs two tests load by glob, and `vitest.config.ts`. `globbed` says what an
  unseen file loads, where its globs do. For (c) and (d) such a file reaches
  what its globs match, where it counted as reaching everything.
- `scripts/mutation-shards/literals.ts`: a glob is compiled only for a file that
  opens as it does. Asked of each file on the way from a helper to its tests, the
  whole set took 42 seconds for `test/feed/helpers.ts`; it takes one.

## Contract touches

None. It changes CI only.

## Test plan

`test/scripts/mutation-shards.node.test.ts`, on a hand-built graph: each edge
above, each unknown case, the reasons it prints, a static shard, a helper only
tests with no shard import, and a scope file that imports one. The last cases
cruise this repository, and hold the setup files that vitest's real config names,
and what they import, to every shard.

**What else changes.** Asked of each of the 3,937 files on main at 0784e89a1, the
picker's answer changes for these, and for no other:

| files                                                                                        | before (of 48) | after     |
| -------------------------------------------------------------------------------------------- | -------------- | --------- |
| 79 test helpers and fixtures                                                                 | 48             | 2 to 45   |
| 35 files a helper names: iOS shell scripts and settings                                      | 48             | 2         |
| 3 tests that load modules by glob, when they change themselves                               | 46 to 48       | 3 to 43   |
| 34 of the acceptance suite's code                                                            | 2              | 3 to 48   |
| 32 code files outside `src/`: lint rules and their config, scripts, `design/`, `e2e/`        | 2 to 3         | 10 to 48  |
| 43 data files such code names: the iOS app's generated design files, `e2e/audit/data`'s rows | 2 to 3         | 11 and 12 |

(2 is the shards with no report, which always run.) So an iOS change that
regenerates the design output runs ten of the website's shards. A test reads those
files, and it reaches the shards' static mutants.

Against Vite's own graph: over the 12,932
pairs of a shard and a test that Stryker ran for it in main's reports, the
picker's graph reaches the shard from the test every time.

**The proof on recorded kills** (`scripts/mutation-picker-proof.ts`, run by hand).
Main's cold run records which test killed each mutant. If a changed file can
alter that kill, the killing test loads the file, so the picker has to keep the
mutant's shard. The script asks it of every recorded kill and every file outside
`src/` that the killing test imports and no shard mutates. It works out what a
test imports with TypeScript's own resolver, not the picker's graph, so an import
missing from that graph would show. It does not read globs, paths in literals or
computed imports, which the tests above cover.

On main's run 51730423854, over 46 shards and 106 files, it checked 110,089 pairs
of a file and a kill by a test that loads it. The picker keeps the shard for every
one. Two controls show it can fail: with the picker following only direct imports,
64 pairs fall outside the shards it keeps (asked of helpers alone), and with the
rule for code outside `src/` taken out, 25 do. Three test files gone since that
run are not checked.

**The backtest** (design 360's, a one-off script) covers less than it did for
design 360. For three pairs of consecutive main runs, the rule is asked of the
diff between them, less the files that keep every shard on their own, and each
shard it would skip is compared mutant by mutant, where both runs have its report
(46, 46, 45 and 46 of 48).

| main runs              | changes asked | shards skipped | with a mutant whose detection changed |
| ---------------------- | ------------- | -------------- | ------------------------------------- |
| e3662fe7f to baeb26798 | 21            | 9              | 0                                     |
| baeb26798 to ca42feb5a | 41            | 26             | 0                                     |
| ca42feb5a to d1b0dbcc7 | 119           | 11             | 0                                     |

The helper that changed in each pair was `workflow-step.ts` once and
`ios-machine.ts` twice, which only tests of scripts load. So it shows that the
rule skips those safely, and says nothing of a helper whose tests kill the
website's mutants. The proof above is what covers those.

Closes #2297, #2253, #2315.
