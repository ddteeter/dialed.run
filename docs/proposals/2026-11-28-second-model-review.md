# Second-model review — proposal

**Status:** approved by the owner, 2026-11-28, and built in this PR:
`scripts/review/`, `pr-ready` step 2 and the lane-brief item in
`coordinating-a-wave`. §2's threshold was set after the approval (see
there).

## Why

A Claude lane writes the code, Claude self-reviews it (`docs/pr-self-review.md`),
and the gates that check it were written by Claude too. What none of them
can see, a model trained differently might. On 2026-11-28 the owner chose
Codex as an adversarial second reviewer, with these calls:

- **Local, before `ship`, not GitHub's automatic review.**
  - A GitHub review posts public comments. On a D-204 security fix, that
    would describe the gap before it is deployed.
  - It reports no check status, so `ship` can't wait on it.
  - A fix made after CI starts costs another CI round, about 70 minutes.
- **Risky PRs only**, with "risky" defined from a pilot (§2).
- **A pilot first**, on three merged PRs: two with a bug found after
  merge, and one with none known, as the noise control.

## 1 · The pilot

Each PR's head was checked out in a worktree and reviewed against its
merge base. The command and prompt are §3.1's, at high reasoning. Every
finding was then read against `main` (81b633a1b; 1176a02b0 for the 6.2
runs).

**Round 1: the older models.** The CLI was then 0.154, and the server
offers the newest models only to newer clients (§3.1). So round 1 ran
`gpt-6-astra` on all three PRs, plus `gpt-5.6-sol` on the two PRs with a
known bug.

| PR                                         | size            | known bug found after merge                                            | 6-astra             | 5.6-sol             |
| ------------------------------------------ | --------------- | ---------------------------------------------------------------------- | ------------------- | ------------------- |
| #1232 deletion link                        | 56 files, +8.4k | #1237: a spent link with no deletion scheduled can never be sent again | caught; 4, all real | caught; 4, all real |
| #969 access requests, purge, operator mail | 68 files, +6.8k | #1220: the operators' morning email can be sent twice                  | missed; 2, all real | missed; 2, 0 new    |
| #1231 runner purges                        | 23 files, +1.0k | none (the control)                                                     | no findings         | —                   |

**Round 2: the current models.** On CLI 0.172, both PRs with a known
bug were run on `gpt-6.2-astra` and `gpt-6.2-sol`.

| PR    | 6.2-astra                                                                  | 6.2-sol                                                             |
| ----- | -------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| #1232 | caught #1237; 11 findings: 10 real, 1 a design gap the owner then ruled on | caught #1237; 8 findings: 7 real, 1 already fixed on `main` (#1271) |
| #969  | **caught #1220**; 7 findings: 5 real, 2 deliberate trade-offs              | **caught #1220**; 4 findings: 3 real, 1 by design                   |

Both 6.2 models caught #1220, the bug neither round-1 model found. It is
an interaction across files: #969 moved the morning digest to the
`operator_email` kind, a 15-line change in a 68-file PR, and the rule
that a scheduled kind gets no outbox grace sits in
`src/modules/ops/outbox/outbox.ts`, outside the diff. The diagram audit
also found it, and the review comes on top of the audit, never in place
of it.

**What was found.** Across both rounds, the pilot turned up 14 problems
still on `main`, on top of the known #1237 and #1220:

- 10 are filed: #1277–#1280, #1282 and #1284–#1288;
- 4 are tracked privately under D-204 until they are fixed.

One finding was real but gave the wrong trigger (#1279: Codex blamed a
second token, when the cause is one token opened twice), so each finding
still needs reading before anyone fixes it. Noise was low: one finding
(on `main` it was already fixed), plus three calls that the code's own
comments or history show were deliberate.

**What the findings have in common.** Nearly all are law-2, law-8b or
law-6 gaps in code that claims, spends, counts or schedules something:

- a claim whose work sits outside the claim's batch (#1237);
- a fallible read between a claim and its recovery (#1277);
- a cleanup keyed wider than the claim it undoes (#1278);
- a count with no guard on the confirm (#1279);
- a create or an operator action with no idempotency key (#1280, #1286);
- a read that authorises a write it isn't part of (#1282);
- an owed email that outlives the state it describes (#1284);
- a refusal the UI reads as success (#1285).

`docs/pr-self-review.md` already asks about most of these. The second
review earns its place because it checks the code itself, not the
author's account of it.

### Which model

| per review, large PR | 5-hour window  | weekly     | time      |
| -------------------- | -------------- | ---------- | --------- |
| `gpt-6.2-astra`      | 12–16 points   | 2–3 points | 154–179 s |
| `gpt-6.2-sol`        | about 4 points | 0–1 point  | 157–184 s |

Sol 6.2 caught every known bug, including the one tracked privately,
for about a quarter of astra's window. Astra 6.2 found more than sol on
#1232, including the design gap. The owner chose (2026-11-28) **sol
6.2 by default, and astra 6.2 on a PR its coordinator flags** (§2). The
script pins both, so it does not depend on the machine's Codex config.

## 2 · Which PRs are risky

The review's quota is weekly, so "risky" has to be narrow. A trigger by
module was too wide. 62 of the 110 PRs merged in the week to 2026-11-28
touched `account`, `auth`, `safety`, `ops`, `dispatch`, `db`, `env` or
`lib/sql`, most of them design 261's moves and refactors. Reviewing that
many would use up the week.

The pilot's findings sit in the lines that write, claim, count or parse.
So the trigger reads the lines a PR adds instead of the folders it
touches. A PR is risky when either of these holds:

1. **It adds 20 or more risky lines to shipped code.** A risky line is
   a line added under `src/`, outside tests, stories, styles and
   `src/routes/`, that matches one of these:
   - a D1 write: `.insert(`, `.update(`, `.delete(`, `onConflict`;
   - a batch or guard: `db.batch(`, `guarded(`, `runGuarded`;
   - the outbox or a limit: `oweOutbox`, `outboxInsert`, `countLimit`,
     `claim…`;
   - a trust boundary: `z.object`, `.parse(`, `safeParse`;
   - a server function: `createServerFn`.

   Git reads a moved file as a rename, so a move adds no lines. The
   pattern and the threshold (`MIN_LINES`) are in
   `scripts/review/plan.ts`, and `npm run review:codex -- --check` prints
   the count and each line.

   **Why 20, and no schema trigger.** A first count of the week said one
   risky line would match 10 PRs. That count was wrong: a shell loop
   passed the file list to git as one argument. The script's own scanner
   matches 40 of the 110, and narrowing the patterns gets only to 35. So
   the owner set a threshold (2026-11-28). The PRs that add 20 or more
   are #1182 (33), #1158 (27), #1232 (26) and #969 (24), which includes
   both pilot PRs with a known bug, and the control has 1. Eight PRs
   touched the schema or a migration, often trivially (#1185, a squash,
   adds none). Migrations already stop for the owner under the schema
   protocol, so a schema change alone doesn't trigger; the coordinator
   flags a risky one. The §3.4 tally records the count of any later bug
   found in a PR the review skipped, so the threshold can come down if
   small PRs turn out to hide bugs.

2. **Its coordinator flags it** in the lane brief: a security fix, a
   change to auth, account or deletion code, a risky migration, a module
   API change, or a cross-module change the count doesn't see. A flagged PR is
   reviewed by `gpt-6.2-astra`, and every other risky PR by
   `gpt-6.2-sol`.

The coordinator may also exempt a PR that reaches the threshold, saying
why in the brief. A behaviour-neutral refactor is exempt for the same
reason the owner skips reviewing one.

## 3 · What changes

### 3.1 `npm run review:codex`

A script in `scripts/review/`. It runs, with `--astra` for a flagged PR:

```sh
codex exec -m <gpt-6.2-sol|gpt-6.2-astra> -c model_reasoning_effort="high" --disable hooks \
  -s read-only -C <worktree> --color never -o <out> - < <prompt>
```

The prompt names `git diff <merge-base>...HEAD` and takes the review
instructions from `scripts/review/codex-prompt.md` (committed, so a change
to them is reviewed). The instructions:

- point at CLAUDE.md, `.claude/rules/server.md` (laws 1–10) and `docs/contracts.md`;
- ask for P0–P2 findings only, each with file:line and a concrete failure
  scenario;
- rule out style, naming and coverage nits;
- keep Codex inside the worktree, with no writes and no network.

Four facts from the pilot shape the command:

- **`codex exec`, not `codex review`.** `codex review --base <b>` refuses
  a custom prompt, and the laws have to be in the prompt. That also makes
  a `## Code Review Rules` section in AGENTS.md unnecessary, so this
  proposal drops it.
- **Codex CLI 0.172 or later.** The server offers each client only the
  models it supports. CLI 0.154 was offered only `gpt-6-astra` and the
  `gpt-5.6` models, and it was refused the 6.2 models with "not
  supported". The script checks `codex --version` and stops, saying to
  run `codex update`, when the CLI is older.
- **`--disable hooks`.** The repo's `.codex/hooks.json` Stop hook runs
  guardrails. In a worktree without `node_modules` it blocks, and Codex's
  last message turns into an answer to the hook, losing the findings.
- **Output outside the repo.** The findings go to a file under `$TMPDIR`,
  and the script prints its path. On a D-204 fix they describe the gap,
  so they must not land in the repo (`.claude/rules/publishing.md`).

**A usage floor.** Production monitoring comes first on this seat, and a
review takes only what is left. Codex reports the seat's usage on the
first turn of a run, before it runs any tool. The script runs with
`--json`, reads that first reading, and stops the run when the week is
60% used or the 5-hour window is 70% used. A stopped run costs one turn.
The lane writes `skipped: budget (<week>% / <window>%)` in the PR's
section and ships without the review. The two floors are constants at
the top of the script, and the owner moves them once monitoring's usage
is known.

**When Codex is out of budget** (owner, 2026-12-23; design 427). A stopped
run no longer ends the review: the script runs it with Antigravity's CLI
and Gemini 4 Neon, in a throwaway worktree where it can only read and
search. A flagged PR also needs `--allow-antigravity`. Antigravity has its
own floors, and the skip line is printed when it can't review either. The last line names the model that reviewed.

`--check` prints whether the branch is risky (§2) and runs nothing.

### 3.2 `pr-ready`: a step after self-review

On a risky PR, after step 1, the lane runs `npm run review:codex` with
`run_in_background` and ends its turn. When it is woken, it treats each
finding as a review comment, that is, as a change request (§Review comments
are change requests):

- **fix it**, with a test that fails without the fix; or
- **reject it with evidence**: the line, test or guard that makes the
  failure scenario impossible. "It's unlikely" is not evidence. A real but
  out-of-scope finding is an issue the lane opens (§Deferring is a write).

The review runs once, before the first push. It is not re-run after its
own fixes.

The PR body gets a **"Second-model review"** section, with one line per
finding: `fixed`, `rejected: <evidence>` or `deferred: #N`. On a D-204
fix, the section holds only the counts ("3 findings: 2 fixed, 1
rejected"), and the details go in the private design doc.

### 3.3 `coordinating-a-wave`: the lane brief

There is one new brief item: `required (flagged: <reason>)`, `by the
check` or `exempt: <reason>`. A flagged lane runs the review with
`--astra`. A lane marked `by the check` runs `--check` once its diff is
in, and reviews if the count reaches the threshold.

### 3.4 Measuring it

The PR sections are the record. After ten risky PRs, a coordinator tallies
the findings fixed, rejected and deferred, the skips, and any later bug
the review missed. For a later bug in a PR the review never ran on, it
records that PR's risky-line count. It then proposes whether to keep the
review, lower or raise the threshold, or drop it.

## 4 · What this costs

- **Lane time:** one to three minutes in the background, plus the time to
  fix what it finds, which is time a later bug would have cost anyway.
- **Quota:** the seat also runs production monitoring, and monitoring
  comes first. Of the seat's limits, the weekly allowance is the one that
  binds, not the 5-hour window. At last week's rate of about four PRs over
  the threshold, plus the flagged ones, sol reviews take a small share of the week, and the few flagged PRs
  that get astra take a few points each. Monitoring keeps the rest. A
  large review takes a big share of the 5-hour window (§1, "Which
  model"), so a lane doesn't run two reviews back to back.
  The usage measured for each run is in the private pilot record. When a
  week runs short, the usage floor (§3.1) skips reviews, never
  monitoring, and the PR sections record each skip. The §3.4 tally
  counts the skips too.
- **No CI change and no forbidden-zone change.** The script and the two
  skill edits are Process, an approved category.
- **Two external tools.** The lane's machine needs the Codex CLI logged in.
  A machine without it skips the step and says so in the PR section. The
  Antigravity CLI is optional: without it, a review past Codex's floor is
  skipped.

## 5 · Not proposed

- GitHub's automatic Codex review, for the reasons in §Why.
- A CI job. It would need a secret and a workflow change, both
  owner-managed, and it would report after the push.
- Reviewing every PR. The control's clean run is one data point, not
  evidence that review is free of noise on routine PRs.
