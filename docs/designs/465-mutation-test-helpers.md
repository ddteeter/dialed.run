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

A file can load the helper through any chain of these:

- an import, as dependency-cruiser resolves it;
- an `import.meta.glob` of modules, when its patterns are written out and stay
  inside the folders the graph holds: the files they match are what it loads;
- a path a string literal names, which is how a test spawns a script and how
  vitest's config names its setup files. The files that name a test are not
  followed: they read its text, and a changed test does not ask them either.

**An unknown case runs what it could change:**

- Every shard, when vitest's config can load the helper: a setup file, or
  anything one imports.
- Every shard, when nothing in the graph imports the helper, when it was
  deleted, and when the file is not code (a fixture, a config).
- A file whose imports nothing can show (an `import(…)` of a computed path, an
  import that does not resolve, a glob outside the graph's folders) counts as
  loading every helper, and so does whatever loads that file.

A doc or another data file that a helper names (f) now counts as a change to
the helper, so it follows the same rule.

## Why it is safe

A helper's text can change a mutant's result only through a test that runs it,
so the question is whether the picker finds every such test. Each way this
repository loads a file is an edge above, and what it cannot read counts as
loading everything. What it cannot find at all is a path put together at runtime
from pieces, which design 360 already names as its gap.

The shards kept before were not a check on helpers either. A PR's shard is
seeded from main's report, and Stryker's incremental run re-tests a mutant when
its own file or a covering **test file** changed. It does not look at what the
test imports, so on a helper change it reused every kill and re-ran the static
mutants. The run that measures a helper change in full is main's, after the
merge: it is not seeded, and it still runs every shard.

## What it saves

Asked of each helper on main at 0784e89a1, with the reports of main's run
51730423854 (46 of 48 shards; the two with no report always run):

| helper                                                | shards before | after |
| ----------------------------------------------------- | ------------- | ----- |
| `test/scripts/ios-machine.ts`, `git-env.ts`           | 48            | 10    |
| `test/lib/copy-rules.ts`                              | 48            | 10    |
| `test/ui/axe.ts`                                      | 48            | 15    |
| `test/modules/feed-fixtures.tsx`                      | 48            | 20    |
| `test/feed/helpers.ts` (171 tests)                    | 48            | 42    |
| `test/apply-migrations.ts`, `test/platform/strict-r2` | 48            | 48    |

The floor of 10 is one file. `scripts/design/ios-contract-files.ts` imports a
computed path, so nothing shows it does not load a helper, and
`test/ios/design-gen.node.test.ts` loads it and reaches ten shards with a static
mutant. It loads only the scripts in `design/`; if it said so in a way the graph
can read, the floor would be 0. Left alone here: it belongs to the iOS design
contract.

## Approach

- `scripts/mutation-shards/select.ts`: `loadersOf` follows the edges back from
  the helper, `whyUnplaced` is the every-shard half, and `helperReasons` asks
  the tests it finds. The walk itself is `scripts/lib/reach.ts`, shared with the
  module-direction check, so a change to it runs every shard as the picker's own
  files do.
- `scripts/mutation-shards/graph.ts`: the graph takes in `acceptance/`, whose
  specs two tests load by glob, and `vitest.config.ts`. `globbed` says what an
  unseen file loads, where its globs do. A file stays `unseen` for the older
  rules, so (c), (d) and (e) answer as they did.

## Contract touches

None. It changes CI only.

## Test plan

`test/scripts/mutation-shards.node.test.ts`, on a hand-built graph: each edge
above, each unknown case, the reasons it prints, a static shard, a helper only
tests with no shard import, and a scope file that imports one. The last cases
cruise this repository.

**The older rules are unchanged.** Asked of every one of the 3,937 files on main,
the picker answers differently for 114: 79 helpers and fixtures, and 35 files a
helper names (iOS shell scripts, which ran every shard too).

**The backtest** (design 360's, a one-off script). For each pair of consecutive
main runs with every shard's report, the rule is asked of the diff between them,
less the files that keep every shard on their own, and each shard it would skip
is compared mutant by mutant. One helper changed in each pair.

| main runs              | changes asked | shards skipped | with a mutant whose detection changed |
| ---------------------- | ------------- | -------------- | ------------------------------------- |
| e3662fe7f to baeb26798 | 21            | 9              | 0                                     |
| baeb26798 to ca42feb5a | 41            | 26             | 0                                     |
| ca42feb5a to d1b0dbcc7 | 119           | 11             | 0                                     |

Closes #2297, #2253.
