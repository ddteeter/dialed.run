# Design: 317 Dependabot and CodeQL alerts in the wave process

## Problem

Dependabot's security updates fix a transitive dependency only by bumping
its parent. When the parent pins the vulnerable version even at its
latest release, no PR opens and the alert sits with nobody's name on it.
CodeQL scans every PR, but nothing blocks a PR that adds an alert, and
new rules or a changed query suite raise alerts on main that no PR
caused. Design 203 handled CodeQL's first scan once; nothing triages the
alerts that come after it.

## Approach

**The ledger is GitHub's alert state plus private drafts** (owner,
2026-11-30). An open alert with no draft in the dialed.run Project is
untriaged; one with a draft is triaged, and the draft holds its
disposition; dismissed or fixed is done. Every alert-derived item stays a
private draft until it is fixed, dependency alerts included, and the
owner approves every dismissal. Nothing in the repo lists alerts.

**`npm run alerts`** (`scripts/alerts.ts`, its logic in
`scripts/alerts/core.ts`) reads the open Dependabot and code-scanning
alerts of this repo and the site through `gh api`, and the Project's
drafts, with the caller's own login. It classifies each alert:

- Dependabot: `awaiting-update` when every installed copy's parent
  already admits the patched version (a refresh or the weekly PR fixes
  it), or `pinned` naming each parent, its version and its range, read
  from the lockfile. Runtime or development scope comes from the alert.
- CodeQL: its zone from the path: `shipped` (`src/`), `test` (`test/`,
  `e2e/`), `archive` (`design/`, `plan/`), else `tooling`.

It prints to stdout and writes no file. `draft` creates a draft for
every untriaged alert (the wave-start step); `sla` creates one only for
an alert open seven days, marks a draft whose alert is past its window,
and exits 1 when it wrote anything (the weekly run on the owner's
machine). Both take `--dry-run`. Each draft carries one line,
`alert-key: <repo>/<tool>/<number>`, so a run finds its own drafts.

**Windows** (open question 1): a draft within 7 days. A runtime or
shipped alert rated high or critical is resolved in 14 days, any other
in 30. Resolved is fixed, overridden, or dismissed with the owner's
approval.

**Dispositions:** fix in a lane (shipped code and runtime dependencies
take the D-204 route); an `overrides` entry past a pin; a dismissal the
owner approves, its comment naming the blocker and what would reopen it;
or wait for the weekly PR.

**Overrides go stale silently**, so `test/architecture/overrides.test.ts`
fails an override once every installed parent's own range admits the
version it forces, and requires a line for it in
`docs/dependencies.md` §Overrides.

**Process:** `docs/dependencies.md` §Alerts; a wave-start step in skill
`coordinating-a-wave`; a line in skill `pr-ready` for a PR blocked by
code scanning. `semver` becomes a dev dependency: both the classifier and
the test compare a version with a range. The owner adds a
code-scanning rule to main's ruleset and turns CodeQL on for the site.

## Contract touches

- Schema changes, new routes, bindings, queues, crons, screens: **none**

## Test plan

All vitest; `scripts/alerts/core.ts` takes data, not `gh`, so no test
touches the network.

- `test/scripts/alerts.test.ts`: parsing refuses a malformed response;
  `awaiting-update` when the only copy's parent admits the patch; `pinned`
  when one of two copies' parents does not, naming that parent; the
  zones, a path at each prefix; the 7-, 14- and 30-day windows on both
  sides; an existing draft is found by its key, not duplicated; a draft
  past its window is marked once.
- `test/architecture/overrides.test.ts`: against fixture lockfiles, a
  stale override fails and a needed one passes; then main's own.

## Issues

- Closes: none. Opens: none (records are private drafts).

## Open questions

1. The windows above are a proposal; the owner set the cadence (wave
   start plus weekly), not the numbers.
