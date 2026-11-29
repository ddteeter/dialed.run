# Second-model review — proposal

**Status:** proposed, 2026-11-28, for the owner's approval. Nothing in §3
is built yet. Once it is approved, §3's items land in this PR, each as
its own commit.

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
merge base. The command and prompt are §3.1's. Every finding was then
read against `main` at 81b633a1b.

| PR                                         | size            | known bug found after merge                                            | caught | other findings | real | noise | time  |
| ------------------------------------------ | --------------- | ---------------------------------------------------------------------- | ------ | -------------- | ---- | ----- | ----- |
| #1232 deletion link                        | 56 files, +8.4k | #1237: a spent link with no deletion scheduled can never be sent again | yes    | 3              | 3    | 0     | 144 s |
| #969 access requests, purge, operator mail | 68 files, +6.8k | #1220: the operators' morning email can be sent twice                  | no     | 2              | 2    | 0     | 164 s |
| #1231 runner purges                        | 23 files, +1.0k | none (the control)                                                     | —      | 0              | —    | 0     | 62 s  |

That makes six findings and all six are real, with no noise. Five were
new and still on `main`. Four are filed as #1277–#1280, and one is
tracked privately under D-204 until it is fixed. One finding was real
but described with the wrong trigger (#1279: Codex blamed a second token;
the cause is one token opened twice), so each finding still needs reading
before it is fixed. No run warned about usage limits. The model
comparison below added one more real finding, #1282.

**What it missed.** #1220 is an interaction across files. #969 switched
the morning digest to the `operator_email` kind, a 15-line change in a
68-file PR. The rule that a scheduled kind gets no outbox grace lives in
`src/modules/ops/outbox/outbox.ts`, and that file is outside the diff.
Here the diagram audit was what caught it, and that stays true. The
second review comes on top of the audit; it does not replace it.

**What the findings have in common.** Each is a law-2 or law-8b gap in
code that claims, spends or counts something:

- a claim with the work it authorises left outside the claim's batch (#1237);
- a fallible read placed between a claim and its recovery (#1277);
- a cleanup keyed wider than the claim it undoes (#1278);
- a count with no guard on the confirm (#1279);
- a create with no idempotency key (#1280).

The self-review list asks about all of these, so the second review
earns its place by checking the code itself instead of the author's own
account of it.

### Which model

The workspace offers `gpt-6-astra` and the `gpt-5.6` models. The pilot
ran `gpt-6-astra` at high reasoning, then ran `gpt-5.6-sol` at high on
both PRs with a known bug.

- **#1232.** Sol caught #1237 too, and three of its four findings match
  astra's. Its fourth is new, real and minor (#1282: a send that races a
  Reopen leaves a link the Reopen was meant to cancel). It missed the
  finding astra alone made.
- **#969.** Sol also missed #1220 and found nothing new. One finding
  half-repeats #1279. The other half reads the cap's designed answer as a
  bug, though the doc comment says an ask past the cap "changes nothing
  and answers the same receipt". Its second finding asks for a rate-limit
  count to be refunded when a later write fails. A rate limit counts
  attempts, so that is by design.

Sol used roughly a quarter less of the seat's usage per review and took
two to three times as long (283–365 s). The owner chose astra (2026-11-28):
its unique catch mattered more, and the usage floor (§3.1) protects
the seat's other work whichever model runs. The script pins `gpt-6-astra`,
so it does not depend on the machine's Codex config.

## 2 · Which PRs are risky

The review's quota is weekly, so "risky" has to be narrow. A trigger by
module was too wide. 62 of the 110 PRs merged in the week to 2026-11-28
touched `account`, `auth`, `safety`, `ops`, `dispatch`, `db`, `env` or
`lib/sql`, most of them design 261's moves and refactors. Reviewing that
many would use up the week.

The pilot's findings sit in the lines that write, claim, count or parse.
So the trigger reads the lines a PR adds instead of the folders it
touches. A PR is risky when either of these holds:

1. **Its added lines write or claim, in shipped code.** These are lines
   added under `src/`, outside tests, stories, styles and `src/routes/`,
   that match one of these:
   - a D1 write: `.insert(`, `.update(`, `.delete(`, `onConflict`;
   - a batch or guard: `db.batch(`, `guarded(`, `runGuarded`;
   - the outbox or a limit: `oweOutbox`, `outboxInsert`, `countLimit`,
     `claim…`;
   - a trust boundary: `z.object`, `.parse(`, `safeParse`;
   - a server function: `createServerFn`.

   Any change to `src/db/schema*` or a migration also counts. Git reads a
   moved file as a rename, so a move adds no lines and doesn't trigger.
   The pattern lives in the script, and `npm run review:codex -- --check`
   prints whether the branch matches and on which lines. Over the same
   week it matches 10 of the 110 PRs: #949, #969, #976, #1032, #1033,
   #1130, #1185, #1224, #1232 and #1246. It catches both pilot PRs with
   a known bug and leaves out the control.

2. **Its coordinator flags it** in the lane brief: a security fix, a
   module API change or a cross-module change the pattern doesn't see.

The coordinator may also exempt a PR the pattern matches, saying why in
the brief. For example, #1185 squashed the migrations into one baseline
and wrote no new SQL. A behaviour-neutral refactor is exempt for the same
reason the owner skips reviewing one.

## 3 · What changes

### 3.1 `npm run review:codex`

A script in `scripts/review/`. It runs:

```sh
codex exec -m <model> -c model_reasoning_effort="high" --disable hooks \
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

Three facts from the pilot shape the command:

- **`codex exec`, not `codex review`.** `codex review --base <b>` refuses
  a custom prompt, and the laws have to be in the prompt. That also makes
  a `## Code Review Rules` section in AGENTS.md unnecessary, so this
  proposal drops it.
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

There is one new brief item: "second-model review: required (path) |
required (flagged: <reason>) | not required". The coordinator sets it from
`npm run review:codex -- --check` on the lane's expected files, plus its
own flag. A lane whose diff turns risky partway through runs it anyway.

### 3.4 Measuring it

The PR sections are the record. After ten risky PRs, a coordinator tallies
the findings fixed, rejected and deferred, and any later bug the review
missed, and proposes whether to keep it, widen it or drop it.

## 4 · What this costs

- **Lane time:** one to three minutes in the background, plus the time to
  fix what it finds, which is time a later bug would have cost anyway.
- **Quota:** the seat also runs production monitoring, and monitoring
  comes first. Of the seat's limits, the weekly allowance is the one that
  binds, not the 5-hour window. At last week's rate of about ten matching
  PRs, reviews take a minority of the week and leave monitoring the rest.
  The usage measured for each run is in the private pilot record. When a
  week runs short, the usage floor (§3.1) skips reviews, never
  monitoring, and the PR sections record each skip. The §3.4 tally
  counts the skips too.
- **Open: medium reasoning.** A re-run at medium would show whether the
  #1237 catch survives at a lower cost. It isn't needed to start.
- **No CI change and no forbidden-zone change.** The script and the two
  skill edits are Process, an approved category.
- **One external tool.** The lane's machine needs the Codex CLI logged in.
  A machine without it skips the step and says so in the PR section.

## 5 · Not proposed

- GitHub's automatic Codex review, for the reasons in §Why.
- A CI job. It would need a secret and a workflow change, both
  owner-managed, and it would report after the push.
- Reviewing every PR. The control's clean run is one data point, not
  evidence that review is free of noise on routine PRs.
