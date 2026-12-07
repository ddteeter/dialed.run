# Design: 360 a docs-only PR runs no Mutation shard (`docs-skip`)

## Problem

A PR that changes only docs still runs Mutation shards, sometimes all 49
of them (#1665: #1657's docs-only run took 882 job-minutes). The shard
selector (design 259) already keeps no shard for a docs change, but it
reads more than the PR's own diff. Changes main made after its reports'
commit count as changed. #1657's run kept every shard because main had
changed `test/auth/background.ts`. A shard with no report to read also
runs. Neither of those is the PR's doing, and main's own push run
measures both.

## The rule

On a PR, every shard is skipped when the PR's own diff
(`origin/<base>...HEAD`) is not empty and every changed path:

1. is under `docs/`, or is a `*.md` outside `src/` and `test/`;
2. is imported by no file in the selector's import graph. That graph is
   dependency-cruiser's, and it resolves `?raw` imports;
3. is named by no string literal in a file under `src`, `test`, `e2e` or
   `scripts`: not as the path, as a folder above it, or as a glob that
   matches it. Literals are read from the TypeScript AST, because comments
   cite docs everywhere. A bare word with no `/`, such as the label
   `"docs"`, is not a path. Neither is a fragment of glob syntax alone,
   such as the `"**/"` a glob is built from.

Anything else runs as today. The `scopes` job emits an empty list, the
matrix is skipped, and the required `Mutation` job counts `skipped` as a
pass, as it already does. A push to main runs every shard.

`design/` is not in the rule. It is a read-only archive, and the ui
token and contrast tests read `design/tokens.js`, `motion.js` and
`*.dc.html` and cover `src/ui` mutants.

## Why it is safe

A mutant's result depends only on the mutated code and the tests that
run against it. A file changes that result only if code or a test reads
it. Code reads a file by importing it, which rule 2 sees (src imports
`docs/legal/*.md` with `?raw`). Or it reads it at runtime through a path
it names, which rule 3 sees (`docs/deployment.md`, `docs/legal/*.md`,
`docs/design-deltas`, `docs/launch/deployment-plan`). A path no import
and no literal reaches is read by nothing, so no mutant's result can
change. The skipped PR's result is main's, which main's push run
measures.

**The gap.** A path assembled at runtime from pieces
(`path.join("docs", name)`, a bare `"docs"` passed to `readdirSync`, a
glob put together from fragments) is not seen. No file does that today. If one is added and a docs PR then
hides a survivor, main's run reports it right after the merge, and opens
"Mutation is red on main".

## Approach

- `scripts/mutation-shards/docs.ts`: the pure rule, `isDocsOnly(changes,
graph, literals)`.
- `scripts/mutation-shards/graph.ts`: `readPathLiterals()`, the string
  literals and template pieces of every file in the graph.
- `scripts/mutation-shards.ts --docs-only <changes>` prints `true` or
  `false`.
- `.github/workflows/mutation.yml`: on a PR, the `scopes` job asks this
  first, on the PR's own diff. `true` gives `[]`, and anything else,
  including a failure, runs today's path. Under the owner's grant for #1665.

## Contract touches

None. It changes CI only: no schema, routes, bindings or screens.

## Test plan

`test/scripts/mutation-shards.node.test.ts`. These cases are pinned on a
hand-built graph and literals:

- a plain doc skips;
- `docs/legal/terms.md` runs (a `?raw` edge);
- `docs/deployment.md` runs (a test literal);
- `design/tokens.js` runs;
- a doc and a src file together run;
- an empty diff runs.

One case per kind of literal: a folder, a glob, `../` and `?raw`. One run
on this repository: a design doc skips, and the legal texts don't.
`test/architecture/workflow-floor.test.ts` pins that the workflow asks
first, on the PR's own diff, before main's reports. actionlint and
zizmor pass on the workflow.

## Issues

- Addresses #1665, part 1. The coverage-based skip, shadow mode and the
  static mutants stay there for wave 29.

## Open questions

None.
