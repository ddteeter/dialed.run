# Design: 427 a second tool for the second-model review

## Problem

`npm run review:codex` stops at the Codex seat's usage floor and prints
`skipped: budget`, and the risky PR ships without a second-model review.
The owner has an Antigravity plan used for nothing else, and wants it to
do the review when Codex can't (2026-12-23), with Gemini 4 Neon.

## Approach

`scripts/review/codex.ts` still tries Codex first. When the floor stops it,
`antigravity.ts` checks its own allowance and runs the same review with
the `agy` CLI. If that is out too, the skip line is printed as before, with
both readings.

- **Models:** `gemini-4-neon-high`, and `gemini-4-neon-xhigh` on a flagged
  PR (`--astra`). The `review:` line names the model that ran.
- **Floors:** it stops at 90% of the week or 80% of the 5-hour window used. A 900-line diff used 5% and 13% at xhigh,
  and took 12 minutes. `agy usage --json` gives what is left, and the script turns it
  into percent used, so both tools share one check. No reading
  counts as no budget.
- **It cannot change the repo.** Three layers, each on its own:
  1. It works in a detached worktree under the temp folder, with the diff
     in a file, and the worktree is always removed. A link the branch
     commits arrives there as a plain file, so none leads out.
  2. agy runs in plan mode with its terminal sandbox. Its permission rules
     allow reading that worktree and the commands in `READERS`, and deny
     writing, MCP and fetching.
  3. A hook (`agy-hook.ts`, decided in `tool-policy.ts`) sees every tool
     call first. It allows agy's file reader and `READERS`, inside the
     worktree, and refuses the rest, so the review goes on. agy ignores a
     hook that fails, so the script first checks that it refuses a write.
     The branch's own agy folders are removed, and the hook runs outside
     the worktree, so the branch can't bring or change a hook. Afterwards
     a worktree that git sees changed fails the run.
- **The line that was checked is the line that runs.** The hook takes a
  shell line apart, checks each word, and hands agy a new line with every
  word in quotes. The first version judged the line as written, and a
  second reader found six ways the shell read it differently.
- **An unfinished run is not a clean review.** agy reports `SUCCESS` when
  it stops half-way at a refused call, and a clean review is also a short
  answer. So the prompt asks for a closing line, and an answer without it
  is an error, which names the file its text is kept in. The line counts in
  bold or with a full stop too: a finished review is never thrown away for
  how the model wrote its last line.

Not chosen: letting agy run `git`, as Codex does. Its sandbox stops
writes, but `git` takes options that run other programs, and the diff file
makes it unnecessary.

## Contract touches

- Schema, routes, bindings, screens: **none**
- Protected paths: `scripts/review/**` (`owner-approved`)

## Test plan

All in `test/scripts/codex-review.test.ts`, vitest: the models, the floors,
the usage reading, the rules, the closing line, and the commands the hook
allows, rewrites and refuses. The glue that runs git and agy is tried by hand, as
the Codex glue is.

## Issues

- Closes: #2218

## Open questions

- A flagged PR can be a D-204 security fix, so its diff goes to Google
  before it is deployed, as it already goes to OpenAI. Until the owner
  decides, a flagged PR is reviewed by Antigravity only with
  `--allow-antigravity`; `CAN_FLAGGED_FALL_BACK` in `plan.ts` is the
  default to change.
