# Dependencies

How dialed.run's dependencies stay current, what merges itself, and why
that is safe enough (design 156). The configuration is
`.github/dependabot.yml` and `.github/workflows/dependabot-pr.yml`; this
file explains them and does not restate them.

## What happens to an update

1. **Dependabot opens a PR**, weekly and seven days behind each release.
   Security updates skip the wait, and their minor and patch fixes share
   one PR. Every PR costs a full CI and mutation run, which is why
   `dependabot.yml` keeps the groups few.
2. **If it moves a package the bundles ship**, CI's build fails on the
   stale open-source list. `oss-list.yml` rebuilds the list, read-only, and
   `oss-list-commit.yml` commits it to the PR as the automation App. CI
   then runs again on that commit by itself.
3. **`dependabot-pr.yml` classifies it**, with `scripts/dependabot-classify.ts`
   run from main (SA-M38, SA-L10). If every package it names is an npm
   update that semver calls compatible (a minor at 1.0 or above, or a patch
   anywhere but 0.0.x), and every version it adds or moves in the lockfile,
   named or not, is at least seven days old on the registry and was
   published by an account that published that package before, auto-merge
   is armed. A registry or lockfile it cannot read holds the PR. GitHub merges it once every required check passes on the head
   commit, with a merge commit, as the App, so main's deploy and its cold
   mutation run start as they would after any merge. If the checks have
   already passed (GitHub only arms auto-merge while one is pending), the
   job merges it at once, still only at the commit it classified, or at
   that commit with the App's open-source list on top. The list can land
   while the job waits for a runner, and the run it starts doesn't
   classify again, so the job follows the head, but only past commits
   that are all the App's and change the list alone. Every later push by
   Dependabot is classified again; when the answer is not a yes (a hold,
   or a classify that failed), the `disarm` job turns auto-merge off and
   comments on the PR why it no longer merges itself. The required
   `Mutation` check backs it: on a Dependabot PR still set to merge
   itself, it fails unless the newest Dependabot run for the head
   answered yes, so a disarm that failed or never ran still holds the PR.
4. **Anything else waits for you**: majors, 0.x minors, 0.0.x updates, a
   version under seven days old (a security update skips Dependabot's
   cooldown, not this one), a new publisher, and every GitHub Actions bump (Actions run with this repo's
   secrets). Claude posts an impact review on the PR: a verdict, the
   breaking changes, whether each touches this repo (with file and line),
   and its sources. It is advisory. Read the sources before trusting it.
   It runs Claude Code's `opus` alias on the Claude Code version the
   workflow pins, so a new Opus model arrives with a reviewed bump of that
   pin. Two things name the pins. `dependabot-pr.yml`'s Claude Code follows
   the Agent SDK version in `scripts/dependabot-review/package.json`;
   `a11y-review.yml`'s Claude Code and Bun follow its claude-code-action
   tag. The two can differ. After either moves, `npm run pins:claude-code`
   rewrites the versions and their SHA-256 sums (each sum from one source,
   checked against a second), and the `Claude Code pins` job in
   `supply-chain.yml` fails a PR that touches a workflow or that folder
   while they differ (`npm run pins:claude-code:check`). Dependabot does
   not watch that folder, so the SDK moves by hand: set the exact version
   in its package.json, run `npm install --package-lock-only` there, then
   the pin script. The review
   runs once, when the PR opens; a push to the branch does not rerun it.
   A review that failed (before the key existed, say) needs its failed
   job re-run. One that fails within 2 seconds at $0 was refused by the
   API: check billing in the Claude Console, then the key.

The checks that carry an unattended merge are the required set:
`Lint, typecheck, test, build`, `e2e`, `e2e (build)`, `guardrails`,
`Mutation` and `Protected paths`. `Protected paths` runs from main and
passes a PR that changes the checks' own inputs (the gate, Stryker,
lint, build, test and TypeScript configs under every name their tools
look for, workflows, hooks, `scripts/`, `test/architecture/`, `.npmrc`,
the Claude settings, package.json outside its dependency lists, the
guardrails-core pin) only with the `owner-approved` label, which the
owner sets; `protected-paths.yml` lists the files. `wrangler.jsonc` joins
the list with #1304 (owner, 2026-11-29): every merge to main deploys, so
an edit to it is a production change. The label covers one
push: one added before the head was pushed does not count, so a later
push, a Dependabot rebase included, needs it removed and added again. `e2e (build)` exists because the dev server never runs the
production bundle, and the updates most likely to break the app
(Vite, the Cloudflare plugin, TanStack Start, React) can break the build's
server rendering while dev stays green.

**When a self-merging PR fails**, nothing merges and the PR stays open. Fix
it on Dependabot's branch, or close it and let next week's run try again.
**When a PR falls behind main**, comment `@dependabot rebase`, except on
a grouped security PR: Dependabot rebuilds the whole group and fails on
its transitive conflicts. Merge main into that one's branch by hand.
**When a family can't move yet** (TypeScript 7 before a tool supports it),
close its PR with a comment, or add an `ignore` for that major in
`dependabot.yml` saying why and until when.

## Alerts

Design 317. Two kinds of alert reach this repo and the site with no PR
behind them:

- **Dependabot alerts** open when an advisory is published for a version
  in the lockfile. A security update fixes a transitive dependency only
  by bumping its parent, so when the parent pins the vulnerable version
  even at its latest release, no PR opens and nothing else happens.
- **CodeQL alerts** open on main when a rule is added or improved, or
  the query suite changes, against code no PR touched. One that a PR adds
  is the PR's to fix: main's ruleset blocks the merge until it is (a
  false positive is an owner question, never a dismissal by the lane).

**The record is GitHub's alert state and private drafts** (owner,
2026-11-30). An open alert with no draft in the dialed.run Project is
untriaged; a draft names its alerts by `alert-key:` lines and holds the
disposition. Every alert-derived item stays a private draft until the
alert is fixed, dependency alerts included: a PR, an issue, a commit or
a lane message names the draft, never the alert's package and file side
by side.

`npm run alerts` prints every open alert in both repos with why it is
still open: for Dependabot, the dependents whose ranges refuse the fix,
read from the lockfile (`pinned`), or `awaiting-update` when a refresh
or the weekly PR will fix it; for CodeQL, the zone (`shipped`, `test`,
`archive`, `tooling`). `npm run alerts -- draft` drafts every untriaged
alert, one draft per package held by the same pins; the coordinator runs
it at the start of each wave. `npm run alerts -- sla` is the weekly run
on the owner's machine: it drafts alerts a week old that no wave has
reached and marks a draft once an alert passes its window. Both take
`--dry-run`. Its output names open alerts, so it goes nowhere but the
terminal and the private Project.

**Windows**: a draft within 7 days; then resolved within 14 days for a
runtime dependency or code under `src/` rated high or critical, 30 for
anything else. Resolved is one of:

- **fixed in a lane.** A runtime dependency or shipped code takes the
  D-204 route (`.claude/rules/publishing.md`, "Security fixes");
- **overridden** past the pin (§Overrides);
- **dismissed with the owner's approval**, asked in the wave's batched
  owner questions, never by an agent alone. The dismissal's comment names
  the blocker and what would reopen it;
- **updated**, when `awaiting-update` and the weekly PR lands.

## Overrides

`overrides` in package.json forces a version past a dependent's range.
It is for a fix a parent's pin holds back. Nothing tells you when the
parent catches up, so `test/architecture/overrides.node.test.ts` fails an
override pinned to an exact version once every dependent in its scope
takes that version by its own range, or once nothing installed depends
on it. Remove the override then. Each override has a line below, which
the same test reads. An edit to `overrides` is package.json outside its
dependency lists, so it needs the `owner-approved` label.

- `@stryker-mutator/core` › `minimatch`: Stryker takes 10.x only; ESLint
  itself is on 11. One copy of 11 for both (design 337). Scoped to
  Stryker rather than the whole tree, because Spectral's core asks for
  3.x and calls its default export, which 11 does not have, and a nested
  override under Spectral beside a repo-wide one makes npm mark a
  package both share invalid (design 371).
- `@tailwindcss/typography` › `postcss-selector-parser`: the typography
  plugin pins 6.0.10 exactly at its latest release; this moves it to the
  current 6.1 patch (design 337). The built CSS is byte-identical.
- `miniflare` › `sharp`: the alpha miniflare that
  `@cloudflare/vitest-pool-workers` holds pins an exact sharp; this takes
  it to the version the current miniflare already uses (design 337).
  Goes with that alpha, when #502 moves the tests to
  `@cloudflare/vitest-plugin`.
- `miniflare` › `undici`: the same alpha miniflare pins an exact undici
  7.x; as for sharp, the version the current miniflare uses (design 337).
- `typed-rest-client` › `qs`: Stryker's dashboard client pins an exact
  qs 6.15; this moves it within 6.x (design 337).
- `ws`: `@cloudflare/vite-plugin` and both miniflare builds pin exact
  8.x versions; one current 8.x copy for every dependent (design 337).
- `vite-plus` › `@vitest/browser-playwright`:
  eslint-plugin-better-tailwindcss's optional oxlint peer drags in
  vite-plus, whose `@vitest/browser-playwright` peer conflicts with ours;
  this points it at our own copy. Neither oxlint nor vite-plus is
  installed.

## Setup (owner, once)

GitHub settings, invisible in the diff. Do them in this order, after the
PR that adds the workflows has merged:

1. **Create the automation App** (Settings → Developer settings → GitHub
   Apps): no webhook; repository permissions **Contents: read and write**
   and **Pull requests: read and write**, nothing else. Not `Workflows`,
   not `Administration`. Install it on this repository only; another repo
   gets its own App, so a leaked key reaches one repo. Generate a private
   key: the secret is the downloaded `.pem`, whose first line is
   `-----BEGIN RSA PRIVATE KEY-----`. An SSH key there fails the token step
   with "only PKCS#8 is supported", and a mismatched App ID with "401 A JSON
   web token could not be decoded".
2. **Environment `dependabot-merge`**: deployment branches `main` only.
   Variable `AUTOMATION_APP_ID`, secret `AUTOMATION_APP_PRIVATE_KEY`.
3. **Environment `dependabot-review`**: deployment branches `main` only.
   Secret `ANTHROPIC_API_KEY`: a key from its own Anthropic Console
   workspace, with a monthly spend limit (one major's review is about
   $1–3).
4. **Settings → General**: Allow auto-merge on.
5. **Settings → Code security**: Dependabot alerts and security updates
   on, and CodeQL default setup with the extended query suite.
6. **Settings → Actions → General**:
   - Require approval for all external contributors' fork PRs.
   - Allow GitHub's actions, verified creators' actions, and these:
     `anthropics/claude-code-action@*` (`a11y-review.yml` alone uses it),
     `step-security/harden-runner@*`,
     `dependabot/fetch-metadata@*`, and `oven-sh/setup-bun@*`, which
     claude-code-action runs inside itself. An action an allowed action
     calls must be allowed too; when bumping it, read the `uses:` list
     `actions.lock` records under its entry.
   - Require actions to be pinned to a full-length commit SHA. It stays on:
     GitHub counts a workflow listed in `.github/workflows/actions.lock` as
     pinned, so tag `uses:` lines pass it (D-182).
7. **The rulesets on `main`**: add `e2e (build)` to the required checks
   of "main protection", which has no bypass actors. **Require code
   scanning results** (CodeQL at alerts "Errors" and security alerts "High
   or higher", design 317) is a ruleset of its own, "code scanning", which
   repository admins may bypass on pull requests only (owner, 2026-12-01).
   It blocks while CodeQL's analysis of the PR is still running, and does
   not apply to Dependabot's PRs.

   The bypass is for one case. Default setup analyses a PR only when it is
   opened or pushed to with `main` (or another protected branch) as its
   base, and a retarget is neither. So a stacked PR that GitHub retargets
   to `main` when its parent merges never gets an analysis, and is blocked
   ("base branch policy prohibits the merge") with every check green.
   Closing and reopening it starts no analysis either (#1402); it only
   re-runs CI and resets Protected paths. The coordinator merges such a PR
   with `gh pr merge --admin` once every required check is green, and
   never another PR. CodeQL analyses `main` after the merge, and an alert
   that the merge brings in reaches the next `npm run alerts` run. The other way is
   to rebase it onto `main` and ship it again, with a full CI.

Rotate the App's private key yearly (generate a new one, replace the
secret, delete the old key). The Anthropic key rotates the same way.

## Security review

This is a public repository: anyone can fork it, open a PR, and write the
release notes Claude reads. Each part below says what it trusts.

**Gates are on the PR's author, never on `github.actor`.** Under
`pull_request_target` the actor is whoever caused the latest event, and
there is a public technique for making Dependabot the actor of a
`synchronize` on someone else's fork PR (BoostSecurity, "Weaponizing
Dependabot"). Every job checks `pull_request.user.login` and the head
repository. fetch-metadata checks the author, the head commit's author and
its signature again, and fails otherwise. Its `skip-*-verification` inputs
are never set.

**No PR code runs where a secret is.** `pull_request_target` and
`workflow_run` run main's copy of the workflow with this repo's secrets, so
those jobs check out nothing but main, run no npm but the review's one
install of main's own locked Agent SDK, and treat what they are
handed as data. The PR's code runs only in CI's `pull_request` jobs, which
Dependabot runs with a read-only token and no secrets.

**The App is a credential.** Its key in the wrong hands can merge
arbitrary code to main, and so to production, so it is kept small: two
permissions, no `workflows`, one repository, not a bypass actor (its
merges wait on every required check), in an environment only main can
use, minted only in the two jobs that need it. Without `workflows` it most
likely cannot merge a PR that edits `.github/workflows/`, so Actions bumps
stay manual on both counts.

**The open-source list commit** follows dialed.run-site's checklist:
`workflow_run` from main; the triggering run, repository, branch, author
and head SHA all checked; the artifact one regular file under 1 MB, of the
list's exact shape, every link `https://`; no repo or package code run;
pushed without force onto the SHA that was built.

**The Claude review reads text an attacker may have written.** Release
notes, changelogs and package metadata are written by whoever publishes
the package, including someone who has taken over a maintainer's account.
So the review job is built on the assumption that a prompt injection
succeeds, and limits what one can do:

- **No write access**: its token is read-only, and the answer leaves as
  structured output, handed as a job output to a separate job, with no
  model, that posts it.
- **No outbound network but a short list**: `harden-runner` blocks
  everything except the hosts the job installs from and Claude reads
  from (GitHub and the npm registry), none of which shows a stranger what
  was requested. `harden-runner` itself fails open, so the job proves the
  fence before the key reaches any step, and again just before Claude
  runs: two hosts off the list must be unreachable and `sudo` gone, or the
  job stops (SA-L20).
- **Checked programs, the script's settings only**: the job installs the
  Agent SDK from the lockfile in `scripts/dependabot-review/`, with no
  install script and before any step has the key. It fetches Claude Code,
  checks it against a SHA-256 in the workflow, and the script starts that
  one. The repository's own Claude settings are not loaded (setting
  sources: `user` only), so the Read rules in `options.ts` are the ones
  that hold.
- **The key and nothing else**: the script gives Claude an environment of
  its own, with the key and no GitHub token.
- **Narrow tools**: Read, Grep and Glob over the repo; web reads from
  GitHub and the npm registry only, releases included. No shell at all:
  a command runs with the process's environment, where the key is
  (SA-M19). No edits, no web search. The Read tool is denied process state
  and the runner's files; that rule covers the Read tool only.
- **A capped key**: the Anthropic key is a workspace key with a spend
  limit, not an account login.
- **A screened comment**: the post job checks the review's shape and size,
  refuses anything shaped like a credential, defuses every `@`-mention (one
  could summon `@dependabot` or page a person), renders the table and the
  summary itself, escaped, and labels the comment advisory.
- **Main only**: the job checks out main, so no file a PR controls
  (`.claude/`, `CLAUDE.md`, hooks) is in its workspace.
- The logs are public, so the script prints the model and the result's
  numbers, never a message or an error's text. No workflow
  in this repo triggers on comments, so nobody can summon Claude.

What an injection can still do is write a misleading verdict on a PR that
you merge yourself. No automation reads the verdict.

The review calls the Agent SDK itself, rather than claude-code-action.
Anthropic's page on
[API credits for subscribers](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers)
lists "the Claude Agent SDK" under what they cover and "Claude Code" under
what they don't, and the action sets its runs' entrypoint to
`claude-code-github-action`. `a11y-review.yml` still uses the action, so the action stays
on the allowed list (§Setup).

**What auto-merge does and doesn't change.** The real risk is a
compromised release that survives the cooldown: it would merge, deploy,
and run in the build (`ci.yml`'s `bundle` job, which holds no secret;
the deploy job runs only Wrangler, SA-L10). Honestly, merging by hand
would not catch it either; nobody reads a lockfile diff. What does:

- the 7-day cooldown, which the classifier also applies to security
  updates and to every version the lockfile moves, and holding back
  versions from a publisher new to the package (both read from the
  registry);
- `npm audit signatures`: the registry's signature on each installed
  name and version's manifest, and provenance where it was published. It
  does not compare that manifest with the tarball installed;
- `lockfile-lint` in `npm run lint`: every entry from `registry.npmjs.org`
  (or the guardrails-core release, by exact URL), over https, with a full
  sha512 integrity hash;
- `test/architecture/lockfile-shape.test.ts` in `npm test` (SA-M18): every
  entry resolves to exactly the tarball its install path and version
  name, an alias's real name pinned in the test. These two guard every
  PR, agents' included, not only Dependabot's;
- the Cloudflare secrets in a `production` environment and a token scoped
  to what deploy needs (`docs/deployment.md` §7).

**Install scripts** (R-166, SA-L10): `.npmrc` sets
`strict-allow-scripts=true`, so an install runs a dependency's install
script only when `allowScripts` in `package.json` names the package
(workerd, esbuild, canvas, fsevents today), and any other script fails the
install with `ESTRICTALLOWSCRIPTS`. Approve a new one with
`npm approve-scripts <pkg> --no-allow-scripts-pin`. An entry set to
`false` refuses a package's script and still installs the package; the
test names the refused ones, each with its reason. The entries are bare
names, so any later version of a named package runs its script: a pinned
entry would fail every esbuild or workerd bump until re-approved. Both
settings are npm 11.19's; `engine-strict=true` and the `engines` floor
(npm 11.19, Node 24.20) stop an older npm, which would ignore them, and
every `setup-node` sets `check-latest`, or names the Node floor itself
as its version (`mutation.yml`), so CI's Node meets the floor.
`test/architecture/install-scripts.test.ts` pins all of it. The allowlist
does nothing about code the build loads.

## The CI floor

Design 196 (#546). Three checks on the workflows themselves, on top of the
lockfile and `actionlint`:

- **`harden-runner` is the first step of every job**, and
  `test/architecture/workflow-floor.test.ts` fails a job without it. A new
  job starts at `egress-policy: audit`, which reports the hosts it reaches
  and blocks none; its run's summary links the report. A job moves to
  `block`, with that list as `allowed-endpoints`, when the list is short
  enough to keep. The two Claude review jobs are on `block` already.
- **`zizmor`** (`supply-chain.yml`) reads `.github/` on every PR for
  template injection, permissions wider than a job uses, credentials left
  in a checkout and unpinned actions. Fix a finding. An ignore is for a
  line the owner has reviewed, with its reason beside it; the same test
  pins the list.
- **Dependency review** (`supply-chain.yml`) fails a PR that adds a
  dependency with a known vulnerability, or with a licence that is not on
  the workflow's list of licences an AGPL-3.0 work can combine with. A new
  licence is the owner's call, and so is each package the workflow exempts
  by name.

**The workflow lockfile** (D-182, #601). Every `uses:` names a full version
tag (`actions/checkout@v7.0.1`, never `@v7` or a commit), and
`.github/workflows/actions.lock` records the commit each tag resolved to,
transitive actions included (claude-code-action's `oven-sh/setup-bun`).
The lock is generated: run `gh actions-lock` (the `github/gh-actions-lock`
extension) and commit what it writes; never edit it by hand, and
`gh actions-lock --no-fix` checks it without writing. Dependabot
regenerates a workflow's entry in its own action-bump PR, but only for a
workflow already in the lock: **a new workflow is onboarded by hand**, by
running `gh actions-lock` in the PR that adds it.
`test/architecture/workflow-floor.test.ts` fails a `uses:` that is not a
full tag, and a workflow whose actions differ from the lock's list for it.
An earlier attempt (before D-182) kept the SHA pins beside a tag-keyed
lock, and every workflow failed at startup with "The lockfile is missing";
the two do not mix.

`zizmor` and `actionlint` are release binaries at a pinned checksum, not
actions, so Dependabot does not see them. Bump the version and the
checksum together, by hand, from the release's published digest.
