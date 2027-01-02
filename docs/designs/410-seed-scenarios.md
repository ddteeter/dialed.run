# Design: 410 seed scenarios for the friends journeys (#2165)

## Problem

The seed server (design 387) makes an account, and fills it with nothing or
with one piece. The iPhone app's friends journeys need runs, kits, a feed, the
Call and a new runner at each gate, and no package owned them.

## Approach

One file per feature in `e2e/support/seed-scenarios/`:

| scenario                       | leaves                                                                    |
| ------------------------------ | ------------------------------------------------------------------------- |
| `empty-closet`, `closet-piece` | as design 387 has them                                                    |
| `full-closet`                  | a piece in each group, one kit worn, one piece retired, a link that reads |
| `run-waiting`                  | a run with no kit; `conditions: false`, `earlierKit: true`                |
| `kit-without-verdict`          | a run and its kit, not judged                                             |
| `following-feed`               | two followed runners' shared runs, one with a photo                       |
| `followed-run`                 | one more followed runner's shared run, with no photo                      |
| `photo-feed`                   | four followed runners' runs: a bright, a dark and a busy photo, then none |
| `your-conditions`              | five runners who shared a run in this weather, four dialed                |
| `call-learning`, `call-ready`  | one verdict under what the Call needs, and one over                       |
| `onboarded`, `leaving`         | past every gate; asked to delete the account                              |

`POST /accounts` also takes `stopAt`: `unconfirmed` or `no-handle`. An account
made without it has onboarding still to do, and every scenario but the first
two finishes it.

- **A scenario acts as the runner.** The seed server remembers, in memory, the
  accounts it made. A scenario signs one in to the website, calls the server
  functions its pages call, and signs out. Other runners are real accounts too.
- **Each step reads its row back**, because a server function that refuses
  still answers 200.
- **Written straight to the local databases**, because no endpoint makes them
  here: past weather and the forecast (there is no provider key), the saved
  city's name and time zone (one needs the Worker's own secret, the other the
  same provider), a photo that has passed the screening,
  and a shop link already read.
- **Each journey counts its own five runners.** Everyone who has shared a run
  before a `your-conditions` is taken out of the totals first.

## Contract touches

Schema, routes, bindings, queues, crons, screens: **none**. No protected path.

## Test plan

- Playwright, `e2e/support/seed-scenarios.spec.ts`: each scenario opened on the
  website as its runner. It has to be e2e, as design 387's is: the subject is a
  running Worker.
- `seed-server.spec.ts` passes unchanged.

## Issues

- Closes: #2165. Opens: none.

## Open questions

- `/v1` answers only the closet on this base, so the checks read web pages. The
  Swift journeys read the rest over `/v1`.
