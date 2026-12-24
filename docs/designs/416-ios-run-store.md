# Design: 416 the runs ready to log, kept on the phone

> Step 1 of #1972 (FEAT-04a), stacked on design 404. No screens.
> Plan: `docs/ios/workplan/08-screens.md`, FEAT-04a.

## Problem

Design 404 notices a finished run and holds the rules for which are ready to
log. Nothing keeps that between launches, and no screen can read it. The Feed,
Log a run and the kit screens all need the same list.

## Approach

A logic package, `DialedRunStore`:

| piece           | what it is                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `LoggableRun`   | one run as every screen shares it: when, how far, whether it was sent, and whether it opens at the kit or at the verdict |
| `RunStore`      | the protocol the screens take: list, open, send, attached a kit, saved a verdict                                         |
| `RunSource`     | what is asked of the server about a run already sent. The API client becomes it later                                    |
| `PhoneRunStore` | the real one, over `RunIntake`, `Outbox` and `RunSource`                                                                 |
| `RunOwnership`  | what the app tells the store about the session: signed in as, hide, forget all                                           |
| `IntakeFile`    | 404's `RunIntakeStore`, as one JSON file                                                                                 |

- **Two files, one writer each.** `RunIntake` writes what it noticed;
  `PhoneRunStore` writes what came after: the server's id for the run, the
  distance it was sent with, its kit. They meet only by the workout's id.
- **Once a run is sent, the server's facts win.** Health may still change its
  copy, and a run found to be already there can have another distance.
- **A run leaves when it has a verdict** (owner, 2026-12-22), given here or on
  the web. A sent run is read again when it is opened, and `refresh()` reads
  them all. A run deleted on the web leaves too.
- **A typed distance is kept only once it is sent.** Until then it is the
  form's, so one the runner discards is never sent later.
- **Sending twice is safe.** The key is the run's id from when it was noticed.
- **No signal is not an answer.** The run is shown as last known.
- **Nobody sees another runner's runs.** The store keeps whose they are, so no
  caller compares:

  | when                                         | the app calls   | the runs                                 |
  | -------------------------------------------- | --------------- | ---------------------------------------- |
  | the runner signs out                         | `forgetAll()`   | gone, with their notifications           |
  | the session ends, or a start finds none      | `hide()`        | kept, not shown, also after a restart    |
  | a start with a session                       | nothing yet     | shown, unless they were hidden           |
  | the server says who is signed in, every time | `signedIn(as:)` | kept if theirs, gone if another runner's |

  Runs with no record of whose they are are forgotten. While they are hidden,
  Health is not read either, so a run finished then is noticed when they are
  back. An answer on its way at a change is dropped.

- **A run the server refuses for good leaves the list** (`CONFLICT`, design
  379). It does not say why, so no screen may say the runner deleted it.
  After any other failure it stays and can be sent again. After the day's
  limit it stays past the 12 hours too, since the runner is told to log it
  tomorrow.
- **A phone with no space left can still hide and forget.** Forgetting only
  deletes. A mark that cannot be written is kept in memory, and the next start
  with no session hides them again. `hide()` throws only where whose they are
  may not be read yet.
- **Both files stay out of backups**: they hold what Health said. A file this
  build cannot read counts as none; one it may not read yet (a locked phone)
  throws.

## Not in this change

- The screens, the Feed's line, and starting it at launch: #1972's later steps.
- `Outbox`'s and `RunSource`'s real halves: they need the client (#1960).

## Contract touches

- Schema, routes, bindings, queues, crons, `/v1`: **none**.
- `ios/project.yml`: `DialedRunStore`'s two lines, on the list the owner
  approved on 2026-12-22.

## Test plan

`swift test` on macOS, at 100%: `IntakeFileTests` (everything comes back equal,
backups, an unreadable file), `PhoneRunStoreTests` (over a real `RunIntake` with
fakes at the edges: each step of logging, a resend, a run already there, a
deleted one, no signal), `RunOwnerTests` (each row above).

## Issues

- Advances #1972. Closes none.

## Open questions

- Proceeding on this unless vetoed: a run whose kit was taken off on the web
  goes back to asking for a kit, and stays in the list.
