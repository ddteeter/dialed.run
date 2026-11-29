# Design: 299 the docs after the first deploy

> Wave 21, lane 21d, PR 1. Docs only. PR 2 (the Desk denylist form,
> design 298) is separate.

## Problem

The first deploy happened on 2026-11-28. The runbook (`docs/deployment.md`)
and the plan (`docs/launch/deployment-plan.md`) still describe the time
before it: no deploy, placeholder D1 ids, a deploy token whose scopes were
unverified, Sentry's old alert screens. The deploy also turned up steps
neither has. #1267 lists them.

## Approach

One edit per bullet of #1267, each where a reader standing up the app, or a
second environment, meets it:

| bullet                         | where                                                                                                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| never deployed, placeholder id | runbook intro: deployed 2026-11-28, production ids in `wrangler.jsonc` (#1223); §1 says what a new environment does; plan §1's row                                                                              |
| R2 must be enabled             | runbook §2, before the bucket commands (error 10042); plan §1's row                                                                                                                                             |
| `--secrets-file`               | runbook §5: the file as an alternative to `secret put`, and its two traps. Read in wrangler 4.160's bundle: `parseAndExpandDotEnv` lets `process.env` win, and the bundled dotenv-expand 13 turns `\$` into `$` |
| `wrangler.jsonc` protection    | owner's call 2026-11-29: add it to the list (#1304, the owner's change). Runbook §1 and §7 and `docs/dependencies.md` say a PR that edits it needs the label once #1304 lands                                   |
| two Cloudflare defaults off    | plan §1, two owner rows beside "Zone settings": Web Analytics' automatic setup (#1243, done 2026-11-28) and Email Address Obfuscation                                                                           |
| the token was enough           | runbook §7 and plan §1: the two permissions deployed, Custom Domain and triggers included; "unverified" and its fallback go                                                                                     |
| Sentry's new screens           | runbook §8's two rules: Monitors › Alerts › Create Alert, "An event or issue activity is captured" for the digest rule                                                                                          |
| no workers.dev subdomain       | runbook §7: open Workers & Pages once on a new account before the first deploy                                                                                                                                  |
| legal pages not-found          | plan §11 stage 1: `/privacy`, `/terms`, `/copyright` answer not-found until each text carries the published mark, and sign-up links to them                                                                     |

The plan's line "Task 125 corrects the runbook first" is history and goes.
Nothing else is rewritten: a reader of a section that did not change finds
it as it was.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none** (`wrangler.jsonc` is not edited)
- Screens: none

## Test plan

- `test/ops/deployment-config.node.test.ts` (node): passes; plan §2's
  tables keep every name.
- `npm test` and `npm run build` on the final head (the brief's pre-ship
  checks). No e2e: nothing under `src/` changes.

## Issues

- Closes: #1267
- Opens: #1304 (the Protected paths line, the owner's change)

## Open questions

None. The one decision in #1267 was asked and answered (owner, 2026-11-29,
comment on #1267).
