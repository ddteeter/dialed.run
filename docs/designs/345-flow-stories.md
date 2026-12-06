# Design: 345 four flows' stories match the code (`flow-stories`)

## Problem

The diagram audits (skill `diagram-audit`) of four flows listed where each
story in `docs/diagrams/flows/` says something the code does not do, or
leaves out something it does. A story is a claim about the code, and a
reader trusts it in place of reading the code, so each difference is a
wrong answer waiting for that reader. This lane makes each story say what
the code does on `main` today.

## Approach

Docs only: the four `.c4` files below and nothing in `src/`. Each
difference is re-read against `main` before it is changed (an audit is a
snapshot, and the code may have moved since), then resolved one of three
ways:

- **Story fixed** (the default): the label, the note or the source comment
  says what the code does, in the audit's words where they still hold.
- **Already true**: the code changed and the story now agrees. Said in the
  table, no edit.
- **Code is wrong**: the story keeps describing the code, and an issue in
  the code's area names the problem (PR's Deferred section). This lane
  changes no code, code comments included: a comment an audit says is
  imprecise is listed in an issue for the lane that owns its file.

| flow file          | views                                                    | issues                     |
| ------------------ | -------------------------------------------------------- | -------------------------- |
| `export.c4`        | `exportStory`, `exportRecovery`                          | #996, #1217, #997, #1218   |
| `outbox.c4`        | `outboxStory`, `outboxRecovery`                          | #998, #1221, #999, #1222   |
| `feed.c4`          | `followingStory`, `consensusStory`                       | #1000, #1555, #1001, #1556 |
| `public-photos.c4` | `publicPhotosStory`, `publicPhotosWithdraw`, `…Recovery` | #1630, #1631, #1632        |

`feed.c4` is re-read after #1643 merges, which changes the consensus and
`feed/following/profiles.ts`.

A story past fourteen steps moves a part into a sub-story (skill
`architecture-diagrams`). Each new step carries a `// source:` comment that
`test/architecture/diagram-sources.node.test.ts` resolves.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens implemented: none. A new element for the feed's photo route
  (#1000 D10) goes in `model.c4` beside the feed's other entry points.

## Test plan

- `npm run diagrams:check` (validate with no warnings, formatting).
- `test/architecture/diagram-sources.node.test.ts` (every new cite resolves).
- Each changed view rendered to PNG (sequence layout for the recovery
  views) and read; `npm run diagrams:record` for the PR video.

## Issues

- Closes: #996, #1217, #997, #1218, #998, #1221, #999, #1222, #1000,
  #1555, #1001, #1556, #1630, #1631, #1632.
- Opens: #1652 (an export's email grace runs from the build's start),
  #1653 (four code comments that misstate their code).

## Resolutions

Every difference was re-read against `main` at c76943d29; none was the code
being wrong where the story would have been right. "Story" means the story
now says what the code does.

- **`exportStory`** (#996 D2, D3, D7, D8; #1217 D7, D10, D11): story. 14 steps, unchanged;
  D3 names both buckets in one step to stay at 14.
- **`exportRecovery`** (#997 D1, D4, D5, D6; #1218 D1, D6, D12, D14, D15): story. 16 steps,
  with a new `opt` for a failed mark the dead-letter queue drops.
  #1218 D13: story (the 15 minutes run from the build's start); the code
  should run them from the write, **#1652**. #1218 D1's comment in
  `export-sweep.ts`: **#1653**.
- **`outboxStory`** (#998 D1–D7, D15; #1221 D1, D6): story. 11 steps. D1:
  the withdrawn record is now decided inside the batch. #1221 D1: the
  purge's closet has a fast path now, so it is not listed as drain-only.
- **`outboxRecovery`** (#999 D8–D14; #1222 D10, D14–D16, D18, D19): story. 16 steps,
  with the send to the sender and the sent mark drawn. #999 D14: the
  Desk's line is a total, not by kind. #1222 D19: one event a firing,
  grouped into one Sentry issue a cron a day. Comments in `outbox.ts` and
  `scheduled.ts`: **#1653**.
- **`followingStory`** (#1000 D2–D7, D9, D10; #1555 D1, D2, D4, D8): story. 9 steps.
  #1000 D2 in #1555 D2's form (the compact line is no longer awaited);
  #1000 D3 already true (Show more reads the cursor since #1355). #1000 D10:
  new sub-story `feedPhotoStory` (4 steps) and element
  `cf.app.feed.entries.photo`; the compact line gets `cf.app.feed.compactQuery`.
- **`consensusStory`** (#1001 D1, D8, D11; #1556 D10): story. 11 steps.
- **`publicPhotosStory`** (#1630 D1–D5): story. 10 steps; D3 is a new step.
- **`publicPhotosWithdraw`** (#1631 D7): story. 6 steps.
- **`publicPhotosRecovery`** (#1632 D6, D8, D9): story. 9 steps; D8 is a new
  `opt`. D6's comment in `public-photos.ts`: **#1653**.

## Open questions

None yet.
