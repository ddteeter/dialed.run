# iOS

dialed.run is getting a native iOS app. This folder holds its plan. The
decisions that are law for the whole project are D-250 to D-261 in
`docs/decisions.md`; the epic is #765.

`architecture.md` says how what is built in `ios/` fits together. Each file
under `workplan/` opens with a status table that says what is built, and that
table is the place to look, not this page.

## What is being built

A Swift 6 and SwiftUI app for iPhone (iOS 26 and later, portrait, English,
light and dark), in `ios/` in this repo (D-250, D-257). It talks to the same
Worker as the web app through a versioned JSON API at `api.dialed.run/v1`
(D-252). In its first full version it covers what a runner does on the web,
except the Desk. A few surfaces stay on the web and open in a browser: the
legal pages, the takedown form, the data-export download, Garmin import,
Strava connect, password reset and unsubscribe.

What iOS adds is Apple Health as the run intake (D-256): the app notices a
finished run and asks what you wore.

## The friends build comes first

Friends join through the iOS app on TestFlight, and that build has the core
loop only (D-251):

- sign in with email and password (sign-up and onboarding stay on the web);
- the closet: browse it, open a piece, add a piece by pasting its link;
- log a run from Apple Health with a kit and a verdict;
- photos of a piece and of a kit, from the library or the camera in the app,
  with faces blurred on the phone (online only);
- the Call;
- the feed, read-only, with a Report row on an entry that opens the web's
  report form.

Everything else opens the web until `ios-v1`. The foundations are built for
this cut first, and the API grows one loop at a time.

## Phases

Each phase is a parent issue under #765, and each package in the plan is one
issue under its phase.

| phase      | what                                     | milestone         | plan file                                                                                                                         |
| ---------- | ---------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| P1 (#1899) | The app's API, in the web code           | `ios-foundations` | `workplan/02-api.md`, `workplan/05-testing.md`                                                                                    |
| P2 (#1900) | Swift gates                              | `ios-foundations` | `workplan/04-swift-gates.md`                                                                                                      |
| P3 (#1901) | Repo, toolchain and the agent loop       | `ios-foundations` | `workplan/06-repo.md`, `workplan/05-testing.md`, `workplan/03-platform.md`                                                        |
| P4 (#1902) | Design track and the Swift design system | `ios-foundations` | `workplan/07-design.md`, `workplan/05-testing.md`                                                                                 |
| P5 (#1903) | Platform adapters                        | `ios-foundations` | `workplan/03-platform.md`, `workplan/05-testing.md`                                                                               |
| P6 (#1904) | Proof slice and the TestFlight pipeline  | `friends`         | `workplan/05-testing.md`, `workplan/03-platform.md`, `workplan/06-repo.md`, `workplan/04-swift-gates.md`, `workplan/07-design.md` |
| P7 (#1905) | Friends features                         | `friends`         | `workplan/08-screens.md`                                                                                                          |
| P8 (#1906) | Everything after the friends build       | `ios-v1`          | every file; packages marked `ios-v1` or `later`                                                                                   |

`workplan/09-order.md` has the order, the friends cut as a list, and what waits
on the owner.

## The plan files

| file                         | covers                                                                      |
| ---------------------------- | --------------------------------------------------------------------------- |
| `workplan/00-decisions.md`   | the plan's decisions by id, and which became D-rows                         |
| `workplan/02-api.md`         | the `/v1` operations the app needs, sessions, the parity gate, OpenAPI      |
| `workplan/03-platform.md`    | the app shell, HealthKit, notifications, the API client, telemetry, signing |
| `workplan/04-swift-gates.md` | the Swift pack in guardrails-core, and adopting it here                     |
| `workplan/05-testing.md`     | the test tiers, the simulator loop, the seed server, the proof slice        |
| `workplan/06-repo.md`        | layout, toolchain, CI, rules for agents, release                            |
| `workplan/07-design.md`      | iOS design rounds and the Swift design system                               |
| `workplan/08-screens.md`     | every screen, native or web, and the feature packages                       |
| `workplan/09-order.md`       | dependency order, the friends cut, owner steps                              |

## Working from the plan

1. Take a package's issue. Its body names the section here.
2. Read the package section and the Design section of its file. Paths in the
   plan can move; check one before you rely on it.
3. Write a design doc in `docs/designs/` as for any other work.
4. Stop where the section says "Stop and ask". For iOS those are most often:
   a forbidden-zone file (`guardrails.config.json`, a workflow, a lint
   config), a schema change, a new binding, a new Swift package (D-259), a
   Design ruling, user-facing wording, and anything that needs the paid Apple
   Developer account or a device.

Three rules hold across every package:

- **Gates before Swift** (D-258). No Swift lands in `ios/` until its stop and
  commit gates run.
- **The API is a wire format** (D-255). An installed app lags a deploy, so a
  `/v1` change that breaks an older app is a contract change.
- **The publishing rule covers iOS too** (`.claude/rules/publishing.md`).

## Later, not planned

Ideas the plan ranks after `ios-v1`. None is scheduled, and none has an
issue. They are listed because the first version leaves room for them: logic
lives in packages with no screen attached, so another surface can call it.

1. Notification quick actions
2. Siri and Shortcuts
3. Widgets
4. Garment cut-outs in photos
5. An Apple Watch app
6. A share extension
7. iPad
8. Live Activities

The `/v1` API follows common REST practice (D-252) partly so that it could
later be opened to developers outside the project. That is not planned
either.
