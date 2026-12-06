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
- Opens: one per difference ruled "code is wrong", and one for the
  imprecise code comments; numbers in the resolution table below.

## Resolutions

Filled in as each difference is re-read; one row per difference.

## Open questions

None yet.
