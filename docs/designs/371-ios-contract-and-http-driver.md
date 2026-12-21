# Design: 371 the /v1 contract pipeline and the HTTP acceptance driver

> Epic 300 (#765). Issues #1798 (API-07) and #1800 (#1039's P1). Built as
> five slices, each its own PR, in this order: B1, B2, B5, B3, B4.

## Problem

`/v1` has no machine-readable contract: a client is written by reading
`docs/contracts.md`, and nothing fails when a deploy changes a shape. And
the acceptance specs (design 282) run through one driver that calls the
service layer, so none of them crosses the API's own entry. This lane
writes the contract from the operation table, holds it by tests, and adds
a second driver that speaks HTTP to `/v1`.

## Approach

**B1. The assembler** (`src/modules/api/openapi.ts`, pure, no `env`).
`openApiDocument(rows)` takes the table's rows as design 346's PR 4 shapes
them (`id`, `path`, `scheme`, `params`, `query`, `response`) and answers an
OpenAPI 3.1 document, every schema from `z.toJSONSchema` (draft 2020-12).

- `:pieceId` becomes `{pieceId}`; `operationId` is the row's `id`.
- A parameter is written from its schema's output side where zod can
  represent it (a digit string piped to a number is an integer with its
  bounds), and from its input side where it cannot (a cursor's decode).
- A token row answers one schema per scope. Each is a component, and the
  200 is their `oneOf`, told apart by `scope`. A scope's schema that does
  not say its own scope is refused.
- `Problem` is `apiProblemSchema`. A row documents the statuses its
  scheme's frame can answer, from one table by scheme, and the codes it
  names as its own (design 346 PR 5's `problems`: `NOT_FOUND` where it
  names a thing, `UPSTREAM_UNAVAILABLE` where it reads weather), each
  once. The drift test pins the table's document against `API_PROBLEMS`,
  so a new code must be answered by a row or listed as no row's.
- A token row's 200 carries an `ETag`, and a request whose
  `If-None-Match` names it is a 304 with no body (design 346 PR 5): the
  header parameter, the 200's header and the 304 are on every token row.
  A 304 is no refusal, so it is not a `Problem`.
- A schema the table names (`apiSchemaNames()`, design 346 PR 5: the
  piece and the run, in each scope) is one component of that name,
  referenced wherever an answer holds it: zod writes it under `$defs`,
  read through a registry that keeps zod's own words beside the names,
  and the assembler lifts it into the components once.
- `apiToken` is an HTTP bearer scheme; the server is `API_ORIGIN`.

**The committed file.** `openapi/v1.json` is the table's document. The
table reaches `env`, so only workerd can load it: the drift test
(`test/api/openapi-drift.test.ts`) holds the file with
`toMatchFileSnapshot`, and `npm run openapi` is that one test with
`--update`. No script file. The file is generated, so `.prettierignore`
names `openapi/`. The assembler's own tests use rows they make; the
drift test reads the table's rows as PR 4 (#1872) shapes them.

**The session rows wait for their own slice.** Design 370's rows
(`sign-in`, `sign-out`, `session`) reached the table after the
assembler was built and its mutation run done. They need what it does
not write: a method other than `GET`, a request body, the session's
bearer, a header on sign-in's answer, and each gate's own refusals. The
drift test lists them by id with why, documents every other row, and
refuses a row it cannot write that the list does not name, rather than
writing it as a `GET`. The codes only they answer are listed beside
`METHOD_NOT_ALLOWED` in the codes test. Both lists only shrink. The
slice that writes them reads sign-in's `problems` as the token rows'
are read.

**B2. What the API answers is written open, for a generated client.**
A pass over each answer's schema (a row's 200 and `Problem`), after zod
writes it. What a caller sends (parameters) is left closed.

- An object takes members it does not name: zod stamps
  `additionalProperties: false` on every object it writes, and a member a
  later deploy adds must not be refused.
- An enum takes any value of its type: `anyOf` of the enum and its plain
  type.
- A discriminated union is `oneOf` over `$ref` components with a
  `discriminator` and its `mapping`, and takes anything beside its
  members (`anyOf` with `{}`). Each member is a component named for the
  place and its value (`PiecesEverythingDataTop`), and a member that does
  not say one string value is refused. What a member holds is named
  under the member, so a union two members hold at one place is two sets
  of components. A token row's scopes are written the same way.
- A schema of one type that may be null is a type array
  (`["string", "null"]`). Anything else that may be null keeps its
  `anyOf`.
- Left as zod writes them: a plain union (`anyOf`) is closed, and a
  literal is a `const`.

Tested on rows the tests make, holding a union shaped as the garment
contract's is and nullable fields, and never in the table.
`garmentSchema` itself cannot be an answer: it holds a transform, which
zod cannot write the output of, so a row that answers garments needs a
read schema of its own, as PR 4's piece has.

**Not proven: a generator accepts this.** The open enum, the open
`oneOf`, the discriminator over `$ref` members and the type array follow
swift-openapi-generator's documented patterns. Its documentation does not
list `const`, and does not say whether `additionalProperties: false`
makes a client refuse a member it does not know, which is why the
document leaves it out. No Swift toolchain is on the build machine, so
the generator has not run over the document. Until it has, the spec is
not generator-ready (#1798).

**B5. Spectral** (`test/api/openapi-lint.node.test.ts`).
`@stoplight/spectral-core` and `@stoplight/spectral-rulesets` as dev
dependencies (owner, 2026-12-11): the `oas` ruleset, its recommended
rules, over the committed file and over a document assembled from rows
the test makes. Rules that ask for words the table does
not hold (descriptions, tags, a contact) are off, each with that reason.
The API's own checks run beside it as functions in the test: every path
is under `/v1/`, and every refusal (a 4xx or a 5xx) is a `Problem`. They are not
Spectral rules, because a rule is an object with a `then` member, which
the repo's lint refuses (`unicorn/no-thenable`). Every finding fails the
test, whatever its severity. Both packages depend on `@scarf/scarf`,
which reports each install from a postinstall script: `allowScripts`
refuses it (owner, 2026-12-12), as it does `@sentry/cli`'s, so the
package installs and its script never runs. Spectral's core asks for
minimatch 3, and the repo-wide override forced 11, which breaks the
core's glob matching. A nested override under Spectral beside the
repo-wide one makes npm mark a package both subtrees share invalid, so
the override is scoped instead to the one package that still needs 11
(Stryker), and the core gets its own 3.x
(owner, 2026-12-13: Spectral is maintained, and 3.1.5 is a patched 3.x).

**B3. The HTTP driver** (`acceptance/drivers/http/`, hosts in
`acceptance/hosts/http/`). Its transport is `(Request) => Promise<Response>`:
in `npm test`, `serveApi` with `apiDeps()`, in process, a database per
feature (owner, 2026-12-11). It makes a runner as the API driver does,
mints a read token through `auth/api-tokens`' door, and reads the closet
and the runs over `/v1`, parsing each answer with the contract's schema.
Every step `/v1` cannot make yet falls back to the in-process driver,
composed by the host (one driver never imports another's), and is listed in
`acceptance/behaviours.ts` (`notYetOnHttp`: the port method, typed so a
key that names none does not compile, and what it waits for). The token
is made as Settings makes one; no session is made, so its password
check answers as the runner's own (B4 signs in over `/v1`). First cut
on `/v1/pieces`, hosting the closet's specs: their pieces come over
`/v1`, and a piece's runs and miles from the in-process port, which
`/v1` does not answer yet. Complete when PR 5's run reads land, and
every API feature then has an HTTP host.

**B4. Sessions on the driver**, on top of API-08a: `newRunner` signs in
over `/v1` and holds the bearer, and the first behaviours that claim a
gate become specs (a signed-out caller and a revoked token are refused).

## Contract touches

- Schema, bindings, routes, screens: **none**.
- Protected: `test/architecture/acceptance-catalog.test.ts` (B3);
  `test/architecture/install-scripts.test.ts`, whose refused list gains
  `@scarf/scarf` (B5).
  `knip.json` only if the assembler needs an entry.
- `package.json`: the `openapi` script (B1); two dev dependencies, one
  refused install script, and the `minimatch` override scoped to the
  packages that need it (B5, owner, 2026-12-13), which needs the
  `owner-approved` label.
  The dependencies join the open-source
  page's "Built with" list, so `open-source-list.json` is regenerated.

## Test plan

All vitest. No Playwright spec: the Worker's host switch is already
crossed by design 346's journey step, and B3 adds one step there.

- `test/api/openapi.test.ts` (worker): paths, parameters by side, scoped
  answers, problem statuses by scheme and by a row's own codes, the
  `ETag` and the 304, a named schema as one component, the security
  scheme, two assemblies equal byte for byte.
- `test/api/openapi-drift.test.ts` (worker): the committed file, and
  every code in `API_PROBLEMS` answered by its rows or listed.
- `test/api/openapi-shape.test.ts`, `test/api/open-enums.test.ts`
  (worker): B2's shapes; a scan (`test/api/openapi-document.ts`) that
  finds nothing closed in what the document answers, and finds a
  parameter's enum. The drift test holds the table's document to it.
- `test/api/openapi-lint.node.test.ts` (node): Spectral and the API's
  own checks find nothing in the committed file or an assembled
  document, and each of five made-up faults is named.
- `test/acceptance/http-driver.test.ts` (worker): the transport, the
  token, a refused answer's reading.
- `test/architecture/acceptance-catalog.test.ts`: the HTTP driver hosts
  only features the API driver hosts, the closet among them; once PR 5
  lands, every `api` spec runs on both. `notYetOnHttp`'s keys are held
  to the port methods by the compiler.

## Issues

- Closes: #1798 (B1, B2, B5), #1800 (B3, B4).
- Opens: #2064 (the session rows, `Retry-After` on a 429, `pascal()` on `-`).

## Open questions

- Guess: a parameter's output side is its contract. It holds for `limit`
  and would not for a transform that changes what a caller may send.
- Guess: a component with no name of its own is named for its operation
  and place (`PiecesEverything`).
- Answered by design 346 PR 5: an object two answers hold (a piece, a
  run) is named in the table's registry and written once. A schema the
  table does not name is still written whole where it stands.
- The document's title is `dialed.run API`, and operations carry no
  description: a row holds no words. Wording is the owner's when rows
  gain some.
- Not in this lane: the oasdiff and Schemathesis jobs (workflows), the
  validation corpus, and the generator run.
