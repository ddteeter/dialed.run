# Design: 373 build on call: no static mutants in a mutated file

Status: built during wave 31's push week; lands after its six sprint PRs
(owner, 2026-12-15). Issue #2021, which folds in #1707, #1731 and #1765.

## Problem

A static mutant runs when its module loads, so Stryker cannot tell which
test covers it and re-runs every related test for it. On main's Mutation
run at 767445ed9, 4,165 of 47,182 mutants are static, and they make
1,614,663 of 2,023,868 test executions (80%). One wave-31 push gate spent
5.1 hours on 439 of them. The budget (design 363) pins the counts; it
does not remove them.

## The rule

**A file a Mutation shard mutates builds nothing at module scope.** Its
top level holds imports, exports, types, function declarations, classes
with no static initializer, and `const` declarations whose initializer is
**inert**: it holds nothing Stryker mutates and runs no project code.

Inert is:

- a number, a bigint, `null`, a name, or a property of a name;
- an array or object under `as const` that holds only literals and names.
  Stryker skips everything under an `as` expression
  (`@stryker-mutator/instrumenter`'s `isTypeNode` lists `TSAsExpression`),
  and the 237 such sites on main hold no mutant of any kind;
- a call or `new` of a bare name from a package or the platform, with
  inert arguments (`createContext(undefined)`, `new WeakMap()`,
  `new TextEncoder()`, `Symbol("…")`).

Everything else is a finding: a string, a template, a regex, `true`, an
array or object not under `as const`, arithmetic, a negative number, a
zod call, an arrow function, a call into the project, `let`, a top-level
statement. A bare `"…" as const` is a finding too: a scalar moved out of
mutation that way would leave the ratchet. A prototype of the rule over
main finds **1,446 sites in 473 of the 964 mutated files**, 558 exported:

| kind                                | sites |
| ----------------------------------- | ----- |
| string, template                    | 538   |
| zod schema, and one composed of one | 314   |
| object or array literal             | 270   |
| arithmetic (`60 * 60`), `-4`        | 113   |
| `Set`, `Map`, regex                 | 90    |
| a call (derived value, factory)     | 81    |
| arrow function, other               | 40    |

**The check** is `test/architecture/module-scope.node.test.ts` (`node`
project). It parses each mutated file (the list comes from
`scripts/mutation-shards/select.ts`, as #1844's check reads it) and fails
a finding with its file, line and name. It needs no type checker, so it
is fast. Until the last PR it skips the shards not yet converted, by a
list that only shrinks; then it allows no site.

**Sites that need one instance**, and how each one's mutants are killed:

- **A context** (`createContext` in `PhoneBell.tsx`, `DeskDetail.tsx`,
  the three refusal providers) stays at module scope with an inert
  argument. `createContext(false)` becomes `createContext<boolean |
undefined>(undefined)` and the default is read where the context is
  (`useContext(InDrawer) ?? false`), inside a function, so its mutant is
  covered by the tests that render the reader.
- **A built-in store** (`og/render.ts`'s `WeakMap`,
  `d1-session.ts`'s `AsyncLocalStorage`) is built with no argument: it
  holds no mutant, and the code that reads and fills it is in functions.
- **The auth instance** (`auth/instance.ts`) and **the two request
  caches** (`auth/terms-gate.ts`) call project code, so each becomes a
  function over a module-scope `let` with no initializer, built the
  first time it is asked for. The check names these holders in a short
  list with the reason. A holder credits a file's first test only, so
  their builders (`createAuth`, `requestCache`) are killed by the tests
  that build one themselves inside a test (`test/auth/`, `d1-session`'s
  own tests), not through the holder.
- **The `/g` regex** (`return-path.ts`) is only passed to `replaceAll`,
  which keeps no `lastIndex`, so it is built on call like any other.

**The test side** (the measured comment on #2021): code is also static
when a test file runs it outside a test. `collection-calls.node.test.ts`
gains `beforeAll` and `afterAll` as collection-time scopes, and counts a
callee in any mutated file, so `scripts/`, `e2e/support/` and
`acceptance/dsl/` are covered.

## Measured: building on call in workerd

One scratch test in the `worker` project, medians, microseconds a call,
JIT and jitless within 15% of each other (2026-12-15):

| what                                                     | µs        |
| -------------------------------------------------------- | --------- |
| build a regex; a `Set` of 8                              | 0.01; 0.1 |
| build `z.enum`; a table of 40 rows                       | 2; 2.5    |
| build an input schema (sign-up, username, password)      | 17–34     |
| build the garment union                                  | 250       |
| build the email payload union (on call since design 283) | 680       |
| parse one garment with the union built                   | 2         |
| 200 garments, union built once (today: 0.4 ms)           | 0.8 ms    |
| 200 garments, union built for each row                   | 83 ms     |

So a build is free for everything but a zod object or union, and those
cost a request 20 to 700 µs **if they are built once**. The rule for
schemas is: **build once a request or call chain and pass it down; never
build in a loop or a per-row function.** The codemod lists every
reference to a converted schema that sits in a loop, an iterator
callback, or a function called from one, and those are hoisted by hand
(`tap-list.ts:79`, `closet/service.ts:1198,1233`, `drafts/service.ts:378`
are known). Nothing is cached: a cache credits only the first test that
builds (design 283).

**The garment union (#1707).** `garment-fields.ts` derives its lookups
from the built union, and the closet calls them per field and per row. A
new `as const` table in `garments.ts`, `garmentAttributesByCategory`
(each category's attribute keys as a zod mask, `{ weight: true, … }`),
becomes the one source. `garmentSchema()` builds each variant with
`.pick()` of that table, so the parsed type is unchanged, and
`hasGarmentAttribute`, `garmentTypeOf` and the category order read the
tables and build nothing. A test pins the built union's options to the
table.

## The codemod

`scripts/build-on-call.ts` (`npm run build-on-call -- <shard names>`),
on the TypeScript compiler the repo already has, so no new dependency.
It takes the rule's findings as its work list.

- **Rewrites.** `const NAME = <built>` becomes `function name() { return
<built>; }`, keeping an annotation as the return type and the `export`.
  A `SCREAMING_SNAKE` name becomes camelCase; a camelCase name is kept.
  Every reference is found through the type checker, not by text, so
  `Object.keys(X)`, `` `${X}` ``, `toEqual(X)`, `{ X }`, `ns.X`, import
  and export lists and renamed imports all follow. `typeof X` becomes
  `ReturnType<typeof x>`. A module-scope value that reads a converted one
  converts with it, to a fixed point. A single-literal string gets its
  literal return type only where a second type-check shows it is needed.
- **Class strings.** `eslint.config.js` lints Tailwind classes in
  variables named `…CLASS` or `…class`, and arbitrary values in any
  variable. A function's `return "…"` is in neither's sight, so a
  class-named site (137 of them) becomes `const classes = "…"; return
classes;` inside its function. No lint config changes.
  `test/architecture/targets-and-focus.test.ts` read a control's class
  list through `const NAME = "…"` by text, so it now also reads the
  function form and a component's local named `…Class`, with probes for
  each; without that, 55 controls fail it once their constants are
  functions. A run of four or more class-string functions reads as
  copied code to the clone check, so where one function uses the strings
  they become its locals, by hand, before the codemod runs.
- **Refuses, and prints for a hand edit:** a new name that collides in
  any scope that uses it; destructuring; an annotated arrow; a component
  or context used as a JSX tag; a factory's result that is itself called
  (`captureException = exceptionReporter(…)`, which becomes a function
  declaration that forwards); the holders above. About 100 sites.
- **Leaves alone:** `routeTree.gen.ts`, `design/`, `plan/`, and files no
  shard mutates, except to follow a reference into them.
- It is idempotent, and its output is its own commit. After the sprint
  PRs merge, that commit is dropped and the codemod re-run on the new
  main, in place of resolving conflicts.

## The PRs

Leaves first, so a converted file's count is zero when its PR merges:
a module's constants convert before the `lib` ones they read.

| PR  | shards                                                                                   | sites | mutants | gate, estimated |
| --- | ---------------------------------------------------------------------------------------- | ----- | ------- | --------------- |
| A   | the three `modules/** (tsx)` shards, `modules/call`                                      | 376   | 13,799  | 1.5–2 h         |
| B   | account, auth, api, email, onboarding, notifications, weather, enrichment, products (ts) | 304   | 11,107  | 1.25–1.5 h      |
| C   | closet, feed, ops, runs, safety (ts)                                                     | 346   | 14,261  | 2–2.5 h         |
| D   | `lib`, `ui`, `e2e`, `scripts`, `acceptance`; the check allows no site; pins go           | 420   | 8,015   | 2–2.5 h         |

The estimate is the group's non-static worker-minutes on main (192, 84,
319, 243), plus its static mutants at 6 s each once covered, at 4
workers, plus the 26-minute gate and a quarter for files another group's
references touch. PR A's gate calibrates the rest. Each PR's body gives
the gate's wall time, the mutants, the static count for each file before
and after, and each pin it empties. PR A also carries the codemod and
both checks.

The garment table lands in PR D, not PR A as first planned: the push gate
mutates a changed file whole, so editing `garments.ts` while it still
holds static mutants would put them, and every test related to it, in
PR A's gate. It converts with `lib`.

Each PR is four commits, so a rebase re-runs the script instead of
resolving conflicts: the hand edits for the sites the codemod refuses
(they come first, and rebase like any commit), the codemod's output
untouched, and the checks. PR A has the codemod's own commit before
them. A trial of PR A's output changed 130 production files, all in its
own four shards, and 23 files no shard mutates.

Each later PR's run names the shards already converted as well as its
own. A converted value's use is rewritten wherever it is, so an alias in
a file converted earlier (`const RESEND_PILL = INK_PILL`) becomes a call
at module scope, a new site there, unless that file is a target of the
same run. A trial that converted `src/ui/form.tsx` alone left 12 such
constants in 8 files, and they kept 42 of its 45 static mutants static.

The order stays leaves first (owner, 2026-12-19). A dry run with `lib`
and `ui` first changed 315 mutated files, 193 of them in shards not yet
converted. A gate mutates a changed file whole, statics included, so that
first gate came to the size of the whole sweep's, and 65 of the 408
values it converted were still called while an unconverted module loads.

PR D deletes the codemod once the last shard is converted (owner,
2026-12-15: a one-time script does not stay in the repo). The rule,
`scripts/build-on-call/scope.ts`, stays, because the check reads it.

## Contract touches

- Schema, routes, bindings, queues, crons, screens: **none**.
- `lib/contracts` exports change from values to functions, with the same
  types and behaviour. The garment contract gains
  `garmentAttributesByCategory` (#1707 asked that this go to the owner).
- **Protected paths:** `test/architecture/`, `static-budget.json`,
  `scripts/mutation-shards/`. No workflow edit.

## Test plan

- node: `module-scope.node.test.ts`: no site in the converted shards;
  in-memory probes that fail each kind of finding and pass each inert
  form; the holder list names only real holders.
- node: `collection-calls.node.test.ts`: probes for `beforeAll`,
  `afterAll` and a callee under `scripts/`.
- node: `test/scripts/build-on-call.node.test.ts`: the codemod on
  in-memory fixtures, one for each rewrite and each refusal, and a second
  run that changes nothing.
- worker: `targets-and-focus.test.ts`: probes for each spelling it reads,
  for two hops, and for a name with two texts.
- worker/ui: the existing suite passes unchanged in what it asserts.
  Copy and data modules (`legal-markdown.ts`, the email copy,
  `how-it-works-copy.ts`, `brand-domains.ts`) get snapshot tests where a
  converted mutant has no test that reads it (owner, 2026-12-15).
- worker: the garment union's options against the table; a 200-row closet
  read builds the union once.
- Stryker, per PR, on its changed files, without `--ignoreStatic`: 100%,
  and the static count for each file.

## Issues

- Closes: #2021 (PR D), #1707 (PR A), #1731 (PR B). #1765 closes if no
  pin is left to re-pin.
- Opens: one for the `as const` tables, which hold no mutants at all
  today and so are outside the ratchet (among them `AGE_COPY`,
  `INVITE_COPY`).

## Open questions

- **Owner, 2026-12-15: yes** to the garment table (#1707), and **yes**
  to camelCase names for converted constants (`THEME_KEY` becomes
  `themeKey()`), as #1890 named `navRows()` and `regionCopy()`.
- Proceeding on: arithmetic constants become functions like the rest,
  not precomputed numbers.
