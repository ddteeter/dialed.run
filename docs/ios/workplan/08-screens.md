# iOS plan: screens and feature packages

This file says which of the web's screens the iOS app builds natively, which stay on the web, which build has each one, and which feature package builds it (FEAT-01 to FEAT-12). It also sets the navigation, the root gates, the behaviours every screen shares, and who owns each Swift package. `docs/ios/README.md` is the index of the plan, and `09-order.md` holds the order the packages run in.

## Status

| id       | title                                        | status | cut     | phase |
| -------- | -------------------------------------------- | ------ | ------- | ----- |
| FEAT-01  | Screen ledger and ownership gate             | partly | friends | P7    |
| FEAT-02a | Sign in, root gates and tab shell            | open   | friends | P7    |
| FEAT-02b | Sign-up, access and account gates            | open   | ios-v1  | P8    |
| FEAT-03a | Closet: browse and add by link               | open   | friends | P7    |
| FEAT-03b | Closet: the full form, bulk paste and edits  | open   | ios-v1  | P8    |
| FEAT-04a | Health intake screens                        | open   | friends | P7    |
| FEAT-04b | Manual entry, file import and the runs list  | open   | ios-v1  | P8    |
| FEAT-05a | Authenticated image loader                   | open   | friends | P7    |
| FEAT-05b | Offline states                               | open   | ios-v1  | P8    |
| FEAT-05c | Photo pick, camera and the blur editor       | open   | friends | P7    |
| FEAT-06a | Kit and verdict, online                      | open   | friends | P7    |
| FEAT-06b | Backlog, change pieces and the offline chain | open   | ios-v1  | P8    |
| FEAT-07a | Feed, read-only                              | open   | friends | P7    |
| FEAT-07b | Social actions and people                    | open   | ios-v1  | P8    |
| FEAT-08  | Safety and notifications                     | open   | ios-v1  | P8    |
| FEAT-09a | The Call                                     | open   | friends | P7    |
| FEAT-09b | Onboarding and settings                      | open   | ios-v1  | P8    |
| FEAT-10  | Offline end to end                           | open   | ios-v1  | P8    |
| FEAT-11  | Links and hand-offs                          | open   | ios-v1  | P8    |
| FEAT-12  | Quality sweep and App Store submission       | open   | ios-v1  | P8    |

## Screens

The rule (D-250, and the classing rule recorded in `test/architecture/api-parity-lists.ts` on the sessions branch): a screen is native unless it is the Desk, a page of fixed words, a page reached only from an email link, or the owner has ruled it web-only. The Desk is out of the app entirely (D-250): no row, no hand-off, no link.

**In the friends build every `ios-v1` screen opens the web.** It opens the matching web page in a browser sheet through FEAT-02a's hand-off helper, and the app re-reads what it shows when the sheet closes. A `web` row opens the web in every build.

The ledger the app reads is `ios/parity/screens.json`; a change here is a change there, and a test holds them together. Columns: **Id** is the ledger key (FEAT-01); **Screen** is the plan's row name, with its board id where it has one; **Route** is the file under `src/routes/` (a section of a `$section` route is named after it; "component" means the screen has no route of its own); **Package** builds it; **Cut** is `friends`, `ios-v1` or `web`. Rows marked (new) were added since the plan.

### Sign-in and account

| Id                | Screen                                | Route                                  | Class                        | Package                                                 | Cut     |
| ----------------- | ------------------------------------- | -------------------------------------- | ---------------------------- | ------------------------------------------------------- | ------- |
| `landing`         | Landing, as the native welcome screen | `index.tsx`                            | native                       | FEAT-02b                                                | ios-v1  |
| `log-in`          | Log in (Au7 notice)                   | `auth/login.tsx`                       | native                       | FEAT-02a (email and password), FEAT-02b (Apple, Google) | friends |
| `sign-up`         | Sign up                               | `auth/signup.tsx`                      | native                       | FEAT-02b                                                | ios-v1  |
| `join`            | `/join` invite link                   | `join.tsx`                             | native                       | FEAT-02b, FEAT-11 (link)                                | ios-v1  |
| `request-access`  | Au5 Request access                    | `account/request-access.tsx`           | native                       | FEAT-02b                                                | ios-v1  |
| `check-email`     | Au4 Check your email                  | `account/check-email.tsx`              | native                       | FEAT-02b                                                | ios-v1  |
| `verify-email`    | Verify email link                     | `account/verify.tsx`                   | web: an email link's landing | none                                                    | web     |
| `confirm-access`  | Confirm access (new)                  | `account/confirm-access.tsx`           | web: an email link's landing | none                                                    | web     |
| `deletion-link`   | Deletion link (new)                   | `account/deletion.tsx`                 | web: an email link's landing | none                                                    | web     |
| `forgot`          | Forgot password                       | `account/forgot.tsx`                   | native                       | FEAT-02b                                                | ios-v1  |
| `reset`           | Reset password                        | `account/reset.tsx`                    | web: an email link's landing | none                                                    | web     |
| `confirm-email`   | Confirm-email sheet and band          | `__root.tsx` (sheet), component (band) | native                       | FEAT-02b                                                | ios-v1  |
| `terms`           | Terms prompt                          | `account/terms.tsx`                    | native                       | FEAT-02b                                                | ios-v1  |
| `leaving`         | Leaving (deletion pending)            | `account/leaving.tsx`                  | native                       | FEAT-02b                                                | ios-v1  |
| `handle`          | O0 Handle                             | `onboarding/handle.tsx`                | native                       | FEAT-02b                                                | ios-v1  |
| `username`        | Username change                       | `account/username.tsx`                 | native                       | FEAT-02b                                                | ios-v1  |
| `unsubscribe`     | Unsubscribe landing                   | `account/unsubscribe.tsx`              | web: an email link's landing | none                                                    | web     |
| `export-download` | Data export download                  | `account/export.$token.ts`             | web: D-250                   | none                                                    | web     |
| `sign-out`        | Sign out, sign out everywhere         | component                              | native                       | FEAT-02a                                                | friends |

### Onboarding

| Id            | Screen                                     | Route                      | Class  | Package  | Cut    |
| ------------- | ------------------------------------------ | -------------------------- | ------ | -------- | ------ |
| `calibrate`   | O1 Calibrate the body                      | `onboarding/calibrate.tsx` | native | FEAT-09b | ios-v1 |
| `taplist`     | O3 Tap-list                                | `onboarding/taplist.tsx`   | native | FEAT-09b | ios-v1 |
| `name-pieces` | P2.5 Name the pieces (now with bulk paste) | `onboarding/name.tsx`      | native | FEAT-09b | ios-v1 |
| `now-go-run`  | P3 Now go run                              | `onboarding/done.tsx`      | native | FEAT-09b | ios-v1 |

### Logging: runs, kit, verdict

| Id                  | Screen                                    | Route                       | Class  | Package  | Cut     |
| ------------------- | ----------------------------------------- | --------------------------- | ------ | -------- | ------- |
| `health-pre-prompt` | Health permission pre-prompt (new flow)   | none                        | native | FEAT-04a | friends |
| `runs-ready`        | Runs ready to log (new flow)              | none                        | native | FEAT-04a | friends |
| `first-run-wait`    | Waiting for your first run (new flow)     | none                        | native | FEAT-04a | friends |
| `add-run-file`      | A1 Add a run: file (Garmin part excluded) | `runs/new.tsx`              | native | FEAT-04b | ios-v1  |
| `manual-run`        | R1 Enter by hand                          | `runs/manual.tsx`           | native | FEAT-04b | ios-v1  |
| `runs-list`         | R Runs list                               | `runs/index.tsx`            | native | FEAT-04b | ios-v1  |
| `run-detail`        | R Run detail                              | `runs/$runId.tsx`           | native | FEAT-04b | ios-v1  |
| `set-conditions`    | R2b Set conditions                        | component                   | native | FEAT-04b | ios-v1  |
| `backlog`           | DS2 Verdict backlog                       | `runs/backlog.tsx`          | native | FEAT-06b | ios-v1  |
| `attach-kit`        | A2 Attach the kit                         | `feed/attach.$runId.tsx`    | native | FEAT-06a | friends |
| `category-sheet`    | A2b Category sheet                        | component                   | native | FEAT-06a | friends |
| `verdict`           | A3 Verdict, with Noted                    | `feed/verdict.$entryId.tsx` | native | FEAT-06a | friends |
| `specifics`         | A3b Specifics                             | component                   | native | FEAT-06a | friends |
| `change-pieces`     | Change pieces (new)                       | `feed/pieces.$entryId.tsx`  | native | FEAT-06b | ios-v1  |
| `photo-blur`        | W3 Faces blurred                          | component                   | native | FEAT-05c | friends |

### Closet

| Id                 | Screen                                    | Route                           | Class                  | Package  | Cut     |
| ------------------ | ----------------------------------------- | ------------------------------- | ---------------------- | -------- | ------- |
| `closet`           | C The closet: grid, filters, empty states | `closet/index.tsx`              | native                 | FEAT-03a | friends |
| `piece-detail`     | Y Garment detail, read-only               | `closet/$itemId.tsx`            | native                 | FEAT-03a | friends |
| `piece-photo-edit` | Y's photo: add, replace, remove           | `closet/$itemId.tsx`            | native                 | FEAT-03a | friends |
| `piece-actions`    | Y's retire, delete and correction actions | `closet/$itemId.tsx`            | native                 | FEAT-03b | ios-v1  |
| `add-by-link`      | F Add a piece: one pasted link            | `closet/new.tsx`                | native                 | FEAT-03a | friends |
| `add-piece-form`   | F Add a piece: the form by hand           | `closet/new.tsx`                | native                 | FEAT-03b | ios-v1  |
| `edit-piece`       | F Edit a garment                          | `closet/edit.$itemId.tsx`       | native                 | FEAT-03b | ios-v1  |
| `drafts`           | Drafts: paste several (new)               | `closet/drafts.index.tsx`       | native                 | FEAT-03b | ios-v1  |
| `draft`            | One draft in the form (new)               | `closet/drafts.$draftId.tsx`    | native                 | FEAT-03b | ios-v1  |
| `piece-photo`      | Garment photo GET                         | `closet/photo.$itemId.$size.ts` | native (image loading) | FEAT-05a | friends |

### Feed and people

| Id                   | Screen                                                             | Route                     | Class                           | Package                  | Cut     |
| -------------------- | ------------------------------------------------------------------ | ------------------------- | ------------------------------- | ------------------------ | ------- |
| `following`          | E1 Following feed, read-only                                       | `feed/index.tsx`          | native                          | FEAT-07a                 | friends |
| `your-conditions`    | E2 Your conditions, for the saved city                             | `feed/index.tsx`          | native                          | FEAT-07a                 | friends |
| `entry`              | D Entry detail, without owner or social actions, with a Report row | `feed/entry.$entryId.tsx` | native                          | FEAT-07a                 | friends |
| `entry-photo-delete` | D's Delete photo, on the runner's own entry                        | `feed/entry.$entryId.tsx` | native                          | FEAT-07a                 | friends |
| `entry-actions`      | D's Useful, other owner actions and share                          | `feed/entry.$entryId.tsx` | native                          | FEAT-07b                 | ios-v1  |
| `public-kit`         | Public kit                                                         | `kit/$entryId.tsx`        | native when signed in, else web | FEAT-07b, FEAT-11 (link) | ios-v1  |
| `own-profile`        | G Your profile                                                     | `feed/me.tsx`             | native                          | FEAT-07b                 | ios-v1  |
| `profile`            | H Someone's profile                                                | `feed/u.$handle.tsx`      | native                          | FEAT-07b                 | ios-v1  |
| `public-profile`     | Public profile                                                     | `@{$handle}.tsx`          | native when signed in, else web | FEAT-07b, FEAT-11 (link) | ios-v1  |
| `search`             | Runner search                                                      | `feed/search.tsx`         | native                          | FEAT-07b                 | ios-v1  |
| `entry-photo`        | Entry photo GETs                                                   | `feed/photo.$.tsx`        | native (image loading)          | FEAT-05a                 | friends |

### Safety

| Id         | Screen                                                        | Route                                        | Class                           | Package | Cut    |
| ---------- | ------------------------------------------------------------- | -------------------------------------------- | ------------------------------- | ------- | ------ |
| `report`   | W1 Report (friends: the web's report form in a browser sheet) | component                                    | native                          | FEAT-08 | ios-v1 |
| `blocked`  | W2 Blocked runners                                            | `safety/blocked.tsx`                         | native                          | FEAT-08 | ios-v1 |
| `takedown` | Takedown request and confirm                                  | `takedown/index.tsx`, `takedown/confirm.tsx` | web: for anyone, account or not | none    | web    |
| `bands`    | Removal and review bands                                      | component                                    | native                          | FEAT-08 | ios-v1 |

### Notifications, the Call, settings

| Id                | Screen                                                       | Route                                                                   | Class             | Package                                 | Cut     |
| ----------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------- | ----------------- | --------------------------------------- | ------- |
| `notifications`   | Notifications list                                           | `notifications/index.tsx`                                               | native            | FEAT-08                                 | ios-v1  |
| `bell`            | Bell                                                         | component                                                               | native            | FEAT-08                                 | ios-v1  |
| `push`            | Push registration and switches (new flow)                    | none                                                                    | native            | FEAT-08                                 | ios-v1  |
| `call`            | B2 The Call (C0b below the threshold, C0 and the Call above) | `call/index.tsx`                                                        | native            | FEAT-09a                                | friends |
| `settings`        | U1 Settings index                                            | `onboarding/settings/index.tsx`                                         | native            | FEAT-09b                                | ios-v1  |
| `units`           | Units                                                        | `onboarding/settings/$section.tsx` (`units`)                            | native            | FEAT-09b                                | ios-v1  |
| `sharing`         | Privacy (sharing)                                            | `onboarding/settings/$section.tsx` (`sharing`)                          | native            | FEAT-09b                                | ios-v1  |
| `how-you-run`     | How you run (new)                                            | `onboarding/settings/$section.tsx` (`calibration`)                      | native            | FEAT-09b                                | ios-v1  |
| `account`         | Account index                                                | `account/$section.tsx` (`sign-in`)                                      | native            | FEAT-09b                                | ios-v1  |
| `change-email`    | Change email                                                 | `account/$section.tsx` (`email`)                                        | native            | FEAT-09b                                | ios-v1  |
| `change-password` | Change password                                              | `account/$section.tsx` (`password`)                                     | native            | FEAT-09b                                | ios-v1  |
| `email-settings`  | Notification settings (email)                                | `account/$section.tsx` (`notifications`)                                | native            | FEAT-09b (row), FEAT-08 (push switches) | ios-v1  |
| `api-tokens`      | API tokens (new)                                             | `account/$section.tsx` (`tokens`)                                       | web: owner ruling | none                                    | web     |
| `export-request`  | Export request                                               | component                                                               | native            | FEAT-09b                                | ios-v1  |
| `delete-account`  | Delete account                                               | component                                                               | native            | FEAT-09b                                | ios-v1  |
| `theme`           | Theme                                                        | component                                                               | native            | FEAT-09b                                | ios-v1  |
| `strava`          | Connections (Strava)                                         | `runs/strava.tsx`, `runs/strava-connect.ts`, `runs/strava-callback.tsx` | web: D-250        | none                                    | web     |
| `legal`           | Privacy, terms, copyright, open source                       | `privacy.tsx`, `terms.tsx`, `copyright.tsx`, `open-source.tsx`          | web: fixed words  | none                                    | web     |
| `how-it-works`    | How it works (new)                                           | `how-it-works.tsx`                                                      | web: fixed words  | none                                    | web     |

### Route files that are not screens

The ledger lists these as excluded, each with its reason: every file under `desk/` (the Desk, D-250); `og/*` (share images); `api/*` (handlers, including `api/health.ts` and `api/vitals.ts`, whose iOS counterpart is MetricKit in PLAT-07b); `out/$ref.ts` (a product link-out, which the app opens in the browser); `runs/import.$importId.tsx` (a redirect to A1).

## Design

### Navigation

- **Tabs.** The app's tabs follow the web's `TABS` in `src/ui/tabs.ts`: Feed, Closet, the "+ Log" launcher, Call, You. The launcher is not a tab: it presents the log flow and the tab beneath stays selected. The launcher is a wide "+ Log a run" button just above the bar of four system tabs, as its bottom accessory (round 73, item 26).
- **The friends build.** Feed opens E1 or E2 and pushes D. Closet opens C and pushes Y and the add-by-link screen. The launcher opens "Runs ready to log", then A2, then A3. Call opens the Call. The You tab's root (G) is `ios-v1`; the friends build shows a short list of links to the web, with Sign out below them (round 73, item 11).
- **Push or sheet.** A list that can grow pushes; a short pick or confirm is a sheet. Every web sheet stays a sheet (round 72, item 6).
- **Covers.** Update-required and sign-in are full-screen covers nothing dismisses; so are the terms, leaving, handle and onboarding gates once they are native (`ios-v1`). The session-lapse sign-in sheet is dismissible only by signing out.
- **Ways into logging.** Friends: the launcher, and the local "what did you wear?" notification. The notification opens the screen the run's state calls for: A2 if no kit is attached, otherwise A3 (S-15). No answering from the notification. `ios-v1` adds manual entry and file import in the launcher, the bell's verdicts-waiting count (DS2), a Strava reminder bell row (manual entry with the carried day), and run detail's "log the kit".

### Root gates

The root view is a state machine. Precedence, first match wins: update required (the minimum-version answer of `GET /v1/meta`); signed out; leaving; needs terms; needs a handle or renamed; onboarding unfinished; the tabs.

- The web asks one question, `handleGateQuery` (see `gateOnHandle` in `src/modules/account/route-decisions.ts`), for `has-handle`, `needs-handle`, `renamed`, `needs-terms` or `leaving`. Email confirmation is not a gate: it is a per-action refusal plus a band. Legal pages and sign-out stay reachable from every gate.
- iOS makes onboarding an explicit gate at app start (the web enforces it only from `/`). The gate is asked again on foreground and whenever a write returns the terms or leaving problem. The last known gate is cached; no gate is ever downgraded without an answer from the server.
- **Friends build.** Update required, signed out and the tabs are native. Leaving, terms, handle and onboarding are one "finish this on the web" screen that opens the matching web page and re-asks the gate when the sheet closes; its words for each, and update required's, are round 73, items 13 and 14. A write refused for an unconfirmed email does the same with the web's account page.
- No API operation reads the handle or onboarding state yet (`handleGateQuery` and `requiresOnboardingQuery` are pending in the parity list). FEAT-02a waits for that operation from `02-api.md` (API-11a).

### What every screen shares

1. **Problems map to one place each** (D-252). The generated client's problem types route: authentication required to the session-lapse sheet; terms not accepted to the terms gate; email unconfirmed to the confirm-email sheet (friends: the web hand-off); account leaving to the leaving gate; field issues to field marks keyed by path. The web's codes are in `src/lib/auth-signal.ts`.
2. **A lapsed session keeps the draft** (S-12). The web drops what was typed; iOS does not, on purpose. The draft stays in memory and on disk, a sign-in sheet appears over the form with the email filled in, and after sign-in the same action retries under the same idempotency key. The sheet appears on the first authentication-required answer. The email can't be changed there; the notice's words and the way out are round 73, item 12.
3. **Idempotency.** A key is minted once per user intent and reused on every retry. Runs and entries get phone-made ids (S-19), in the friends build too.
4. **One status per form.** The web's contract is `src/ui/form.tsx` and `src/ui/use-form-submit.ts`. One status per screen gets one sentence per submit and posts it as an accessibility announcement. Sentences live in the one strings table. No `.disabled` on a control: a busy trait and a re-entry guard. No toast or alert for a form failure. Pending is the breathing brackets, still under Reduce Motion.
5. **Measures and days.** Units, temperature bands, distance, pace and the thermal offset come from PLAT-14's Swift package, pinned to golden vectors from `src/lib/contracts/measures.ts` and `temperature.ts`. A run's day is in its observed zone. Measured values wear `Mono` and `Bracketed` (`07-design.md`).
6. **Audience.** One Swift `Audience` matching `src/lib/contracts/audience.ts`, with its words and its fallback for a stored `groups`. The server decides visibility; the client never filters.
7. **Loading and denial.** Skeletons at real size, no spinners. Conditions older than 30 minutes show their age. A denied permission falls back (manual city, the file picker); nothing is gated into uselessness. Portrait only (D-250).

### Health-related screens

The rule (D-256): a prompt only for runs that ended within 12 hours; multisport workouts are ignored (S-16). A run sent from Health carries its start time, duration, distance, indoor flag, effort, a start point rounded to two decimals, and the workout's identifier. It never carries the route, heart rate, energy, cadence, power, or the name of the app that wrote the workout. Health-sourced runs are not counted in published anonymous totals. The screens show and send nothing beyond this; PLAT-04 reads the workout and applies the rule.

### Writes in the friends build

The offline queue is `ios-v1`. In the friends build every write goes straight to the API, but through the `Outbox` protocol with a pass-through behind it (PLAT-04; PLAT-05 puts the queue behind the same protocol), so FEAT-05b, FEAT-06b and FEAT-10 swap in the queue without touching the screens. Photos are writes like the rest: they need a connection, and one that fails stays on the screen to send again or take off. Ids and idempotency keys are minted as if the queue were there.

### The offline loop (`ios-v1`)

The loop runs offline against a Health or manual run and the cached closet (X-05, X-09). Three things the server computes on the web have an offline form:

| On the web                                   | Offline on iOS                                                     |
| -------------------------------------------- | ------------------------------------------------------------------ |
| The run's conditions                         | Shown as pending; the server attaches weather when the run arrives |
| The "MOST LIKELY" kit (`prefillForRunQuery`) | The last kit worn, from the cached closet and local history        |
| Noted's band count                           | "Noted" alone until synced                                         |

Queued order: run, entry attach, verdict, photos. A photo goes up only after its entry exists, and a failed photo never fails the attach. A write the server refuses on replay (terms, unconfirmed email, leaving, a deleted or retired piece, an expired session) is kept as a draft and the runner is told once. If the web and the phone both changed an entry, the later change wins.

### Push (`ios-v1`)

Every bell kind in `src/modules/notifications/service.ts` has a per-kind switch (X-02, X-08): all on by default except `content_kept` and `report_kept`; `content_removed` and `content_hidden` cannot be switched off. Lock-screen text is generic. Opening a push routes through the same target rule as the bell (`src/modules/notifications/target.ts`). The app-icon badge is the unread count only (S-14). When Health is authorised the server does not push `strava_reminder` (S-13); the app reports `healthAuthorized` with its device registration (PLAT-10).

### Design rulings pending

Lanes build structure and content from the web board (S-37) and mark the placeholder until a ruling lands. Each is a `Needs Design` issue labelled `platform:ios`. The launcher, bars and titles, bell placement, sheets, confirms, text sizes, focus, pull to refresh, press-and-hold menus, haptics and how a waiting Health run shows are ruled: `docs/design-deltas/round-72.md`. Every friends screen is ruled: `docs/design-deltas/round-73.md`. It has the web's words in the web's order, except what its item lists.

| Ruling                                                                          | Packages                                        |
| ------------------------------------------------------------------------------- | ----------------------------------------------- |
| Welcome screen; DS2 on iPhone; runs list empty copy with Health; P3 with Health | FEAT-02b, FEAT-08, FEAT-06b, FEAT-04b, FEAT-09b |

### Module ownership

The package layout is `06-repo.md`'s: a feature owns `ios/Packages/Features/<Feature>/` and its `ios/Packages/FeatureUI/<Feature>/`; a store with no Apple-framework calls is a logic package `ios/Packages/Dialed<Name>/`. Platform packages from the foundations (`DialedAPI`, `DialedDomain`, `DialedOutbox`, `DialedAdapters`) are used by feature packages, never owned by them.

- **One owner per package at a time.** A split package's `a` half owns it in P7; its `b` half takes it over in P8. `Features/Media` goes the same way, from FEAT-05c to FEAT-05b. The two halves never run at once.
- **Interfaces first.** A store protocol, with an in-memory fake, lands in its own first PR before any screen that uses it. Other packages code against the protocol only. Until an embedded view's interface lands (a band, the bell), the embedding screen shows a placeholder.

| Package                 | Owns                                                                                                                                                                                                                   | What others use                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| FEAT-02a, then FEAT-02b | the root view and tab scaffold in `ios/App/` (PLAT-01 creates the target; entitlements and `Info.plist` stay with the platform packages), `Features/Auth`, `Features/Gates`, the tab scaffold, the web hand-off helper | tab-content registration, toolbar slot, hand-off helper; the confirm-email sheet trigger (02b) |
| FEAT-03a, then FEAT-03b | `Features/Closet`, `DialedClosetStore`                                                                                                                                                                                 | `ClosetStore` read model                                                                       |
| FEAT-04a, then FEAT-04b | `Features/Runs`, the run model and `RunStore` (a logic package by the same rule)                                                                                                                                       | run model, `RunStore`                                                                          |
| FEAT-05a                | `DialedMedia`                                                                                                                                                                                                          | image loader, `PhotoPager`                                                                     |
| FEAT-05c, then FEAT-05b | `Features/Media`                                                                                                                                                                                                       | photo pick and blur editor screens, queued-state views                                         |
| FEAT-06a, then FEAT-06b | `Features/Log`                                                                                                                                                                                                         | none                                                                                           |
| FEAT-07a, then FEAT-07b | `Features/Feed`; `Features/People` (07b)                                                                                                                                                                               | `PostCard`                                                                                     |
| FEAT-08                 | `Features/Safety`, `Features/Notifications`                                                                                                                                                                            | band views, bell view, push-switches section                                                   |
| FEAT-09a                | `Features/Call`                                                                                                                                                                                                        | none                                                                                           |
| FEAT-09b                | `Features/Onboarding`, `Features/Settings`                                                                                                                                                                             | none                                                                                           |

## Packages

### FEAT-01 Screen ledger and ownership gate

- **Status:** partly (design 401: step 6, the build's read, waits for FEAT-02a's hand-off helper). **Cut:** friends. **Phase:** P7.
- **Goal:** The tables in Screens exist as a checked-in ledger that a test pins against `src/routes/` and that the iOS build reads to know, per cut, which screens are native and which open the web.
- **Paths:** `ios/parity/screens.json` (new); `test/architecture/ios-screens.node.test.ts`, in the root Vitest suite.
- **Depends on:** REPO-01 (`ios/` exists and web tools ignore it).
- **Steps:**
  1. Write the ledger: one row per screen with `id`, `screen`, `file` (under `src/routes/`, or none), `path` (the web URL, with the `$section` value where there is one), `class` (`native`, `web` with a reason, or `excluded` with a reason), `package`, `cut` (`friends`, `ios-v1` or `web`), `status` (`open` or `shipped`) and, once shipped, `swiftType`. Parse it with a zod schema in the test; the build reads the same file.
  2. Route check, both ways: every file under `src/routes/` is a row's `file` or an excluded row; every `file` a row names exists. Read the tree as `api-parity.test.ts` reads source, by `import.meta.glob`.
  3. Ownership check: every native row names a package from the Module ownership table; a `web` or `excluded` row names none.
  4. Cut check: a `friends` row's package is one whose cut in Status is `friends`; the set of `friends` rows is pinned, so changing it is an edit to the pin.
  5. Shipped check: a `shipped` row names a Swift type that exists under `ios/`, found by ast-grep.
  6. The build's read: the app shell's hand-off table (which native screens this build has, and the web path for the rest) is generated from the ledger at build time; it is never typed by hand.
- **Verification:** the suite passes; add a fake file under `src/routes/` and the route check fails until a row is added; mark a row shipped with a missing type and the shipped check fails.
- **Done when:** the ledger loads and every check runs in the root suite at the commit rung; the fakes are removed.
- **Stop and ask:** a route that fits no row; moving any row's cut (D-251 sets the friends set); classing a new screen when the rule above does not settle it.

### FEAT-02a Sign in, root gates and tab shell

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** A friend signs in with email and password, passes the gates, reaches the tabs, and keeps a draft through a lapsed session; every screen the build lacks opens the web.
- **Paths:** `ios/App/`, `ios/Packages/Features/Auth`, `ios/Packages/Features/Gates` and their `FeatureUI` pairs, the web hand-off helper (all new).
- **Depends on:** FEAT-01; the session operations (API-08a: the sessions branch, `feat/ios-api-sessions`, #1799: bearer sign-in, sign-out and `GET /v1/session`); `GET /v1/meta` (on main); the gate-reading operation from `02-api.md` (API-11a); PLAT-13 (Keychain and API client); DES-12, DES-13 (form primitives, sheets, shell).
- **Steps:**
  1. First PR, interfaces only: the tab-content registration protocol, the toolbar slot, and the hand-off helper (open a web path in a browser sheet, call back when it closes).
  2. The root gate machine with its cached last gate: update required, signed out and the tabs native; leaving, terms, handle and onboarding as the one "finish this on the web" screen (round 73, items 13 and 14).
  3. Log in: email and password (round 73, item 1). Sign-up and forgot password are links to the web. The bearer token goes in the Keychain.
  4. The session-lapse sheet over any form, retrying under the same key (S-12; round 73, item 12).
  5. Problem routing from "What every screen shares" item 1, with the friends hand-off for an unconfirmed email.
  6. The You tab's list, with sign out and sign out everywhere, revoking the token on the server (round 73, item 11).
  7. The friends build follows the device's light or dark setting; the account's theme is FEAT-09b's.
- **Verification:** a simulator journey against the local Worker: sign in, see the tabs, sign out; seed one account per gate and see each land on its hand-off; expire the token mid-form and see the draft survive and the retry use the same key; the accessibility audit on each screen; unit tests at the mutation bar on the gate machine and the problem routing. Check that a hand-off reaches a signed-in web page: if the browser sheet carries no web session, the web asks for sign-in once and returns to the page.
- **Done when:** each gate is reachable and cannot be dismissed; a lapsed session returns to the same draft; each problem type has a test; the hand-off opens every `ios-v1` path in the ledger.
- **Stop and ask:** wording round 73 does not give; a hand-off that needs a web sign-in on every open (carrying the app's session to the web is an auth change); any new Swift dependency (D-259).

### FEAT-02b Sign-up, access and account gates

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Native sign-up, request access, check-email and forgot password; native terms, leaving and handle gates; username change; the confirm-email sheet and band; Sign in with Apple and Google.
- **Depends on:** FEAT-02a; the sign-up and account operations in `02-api.md` (API-08b, API-11b, API-16, API-17); PLAT-09b (Sign in with Apple, Google, App Attest), which needs the paid Apple Developer account (organisation enrolment).
- **Steps that carry decisions:** sign-up never signs in, it ends on Au4; App Attest replaces Turnstile and fails closed with a link to the web's sign-up (S-09); Au4 says the same sentence for a new and a known address; the terms gate opens the terms text in the browser and returns to where the runner was; the confirm-email sheet is one root sheet whose lead sentence comes from the trigger (`src/ui/unconfirmed-refusal.tsx`); the welcome screen replaces the landing page.
- **Done when:** each screen in the ledger's FEAT-02b rows is shipped, with its journey and accessibility audit.
- **Stop and ask:** the welcome screen's Design ruling; App Attest on request access, where there is no account to bind, if `02-api.md` leaves it open; wording.

### FEAT-03a Closet: browse and add by link

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** A friend browses the closet, opens a piece, adds one piece by pasting its link, and adds, replaces or removes a piece's photo.
- **Paths:** `ios/Packages/DialedClosetStore`, `ios/Packages/Features/Closet`, `ios/Packages/FeatureUI/Closet` (new).
- **Depends on:** FEAT-01; the closet read operations on the app session (API-10; `GET /v1/pieces` and `GET /v1/pieces/:pieceId` exist on main for API tokens only) and the add-by-link operations (API-12a), from `02-api.md`; FEAT-05a (image loader, through its protocol); PLAT-14 (band labels); DES-11 to DES-13. For the last step alone: API-12c (the piece's photo operations) and FEAT-05c (photo pick and blur editor).
- **Steps:**
  1. First PR: the `ClosetStore` read interface and an in-memory fake.
  2. C: the grid, active pieces first then retired; the group, works-at and coverage filters and Retired, in the one Filter sheet, and Sort as a menu (round 73, items 2 and 16); the empty and generic-pieces states; the saved copy shown with no connection (item 15).
  3. Y, read-only but for its photo: photo, product facts, works-at range, `[UNTESTED]` estimate for a piece with no runs, wear history. Retire, delete and correction open the web.
  4. Add by link, as the web's link-first add: paste, read (`readProductLinkFn`), wait on the read (`linkReadQuery`), show the filled fields, save (`createItemFn`). "Paste several" opens the web's drafts, and "Add by hand" the web's form (round 73, item 4). Validation comes from the generated rules of `garmentSchema` (S-26).
  5. A duplicate gets the web's "already in your closet" answer.
  6. Last, in a PR of its own, so nothing above waits for it: the piece's one photo, through FEAT-05c: on the add form, where it goes up after the piece is saved, and on Y, where it can be added, replaced or removed. Remove asks first, which the web does not (round 73, item 10e). A photo that fails never undoes the save (round 73, item 10d). A photo still being checked says so, as on the web.
- **Verification:** a simulator journey: add a piece by link against the local Worker's seeded product reader, see it in the grid, open it; with step 6, give it a photo from the seeded library and see it on Y; validator fixture corpus; golden vectors for band labels; accessibility audit.
- **Done when:** every state of C and Y has a screen; a photo added on the phone shows on its piece; `ClosetStore` serves its last read with the network off; no hand-written validation.
- **Stop and ask:** wording round 73 does not give. Settled by round 72: a page that cannot be read opens the same form empty, with the link kept (item 10d); pull to refresh is on the feed only (7e).

### FEAT-03b Closet: the full form, bulk paste and edits

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Add and edit a piece by hand, bulk paste with its drafts, retire, unretire, delete, correction and shade. The piece's photo is FEAT-03a's, and the full form uses it.
- **Depends on:** FEAT-03a; the closet write, drafts and correction operations in `02-api.md` (API-12b); FEAT-05c (photo pick and blur editor); FEAT-02b (confirm-email sheet, for a correction).
- **Steps that carry decisions:** the form is category-led from `garmentSchema` (`src/lib/contracts/garments.ts`) with generated validators, never hand-written; delete says what it takes and what it leaves, and a piece any entry references is retired, not deleted; a correction needs a confirmed email; the drafts list follows the web's read states and adds filled drafts, leaving waiting ones.
- **Done when:** the ledger's FEAT-03b rows are shipped with journeys (add by hand, edit, retire, delete, bulk paste) and audits.
- **Stop and ask:** a form too big for one PR (split by category, ask first); Design rulings on sheets versus pushes.

### FEAT-04a Health intake screens

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** A finished Health run becomes a run the friend can log a kit against.
- **Paths:** `ios/Packages/Features/Runs`, `ios/Packages/FeatureUI/Runs`, the run model and `RunStore` package (new). The HealthKit adapter and the local notification are PLAT-04's.
- **Depends on:** FEAT-01; the Health run create operation and the run read in `02-api.md` (API-15a, API-14a; no `health` run source exists in the schema today); PLAT-04 (also the `Outbox` protocol and its pass-through); PLAT-14.
- **Steps:**
  1. First PR: the run model and the `RunStore` interface with a fake.
  2. The pre-prompt before Health's own permission sheet.
  3. "Runs ready to log": the runs PLAT-04 found within the window, each opening A2. A run with no distance shows its duration instead (round 73, item 23).
  4. "Waiting for your first run": Health authorised and no run yet; and the state when Health is denied, which says how to turn it on.
  5. Send the run through the `Outbox` pass-through with its phone-made id and key; a duplicate the server already has shows the existing run. A run that can't be sent has the words of round 73, item 28.
- **Verification:** screen-model tests at the mutation bar (the window and multisport rules are PLAT-04's tests); a journey with a seeded Health workout in the simulator; an on-device check on an iPhone with a paired Apple Watch that a real run raises one prompt and one run.
- **Done when:** one finished run gives one prompt, one row and one run; a resent run makes no second run; the screens send nothing beyond the Health rule.
- **Stop and ask:** any change to the fields sent (D-256); wording of the purpose string. The waiting run and the pre-prompt's words are round 72's items 10f and 10g.

### FEAT-04b Manual entry, file import and the runs list

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** R1 manual entry, A1 file import, the runs list, run detail, set conditions and delete run.
- **Depends on:** FEAT-04a; the run operations in `02-api.md` (API-14b); PLAT-05's queue for offline creates, with offline replay (API-15b).
- **Steps that carry decisions:** file import through the Files importer and "Open in", with the parsed card, retime, duplicate warning and the web's failure sentences; no Garmin (web-only); run detail keeps the weather provider's attribution on screen with the data, and shows "set by you" for a manual reading; set conditions stores a manual reading, which is excluded from aggregates; a run with an entry goes to its verdict or entry, as on the web.
- **Done when:** the ledger's FEAT-04b rows are shipped with journeys for manual entry and file import.
- **Stop and ask:** the runs list empty copy with Health (Design ruling).

### FEAT-05a Authenticated image loader

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** Closet and entry photos load with the bearer token, from the right bucket, with a disk cache.
- **Paths:** `ios/Packages/DialedMedia` (new).
- **Depends on:** FEAT-01; the photo GETs accepting the bearer on the API host (API-13a for the feed's, API-10 for the closet's; `02-api.md`); PLAT-13.
- **Steps:**
  1. First PR: the image-loader protocol and an in-memory fake.
  2. The loader: sends the bearer, knows public from private photos (they live in different buckets), caches on disk, and shows a skeleton at real size while loading.
  3. `PhotoPager`, read-only, for D.
- **Verification:** unit tests at the mutation bar on the cache and bucket choice; a journey that shows a seeded piece's photo and an entry's photos.
- **Done when:** images load with the token; a photo the viewer cannot see shows the not-found state, never a broken image.
- **Stop and ask:** a storage or image package outside the allowlist (D-259).

### FEAT-05b Offline states

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Queued, pending and "kept as a draft" states on every loop screen, photos included.
- **Depends on:** FEAT-05c (the photo screens these states sit on); PLAT-05 (the queue, which takes PLAT-06's `BlurredPhoto`); TEST-05, TEST-08.
- **Steps that carry decisions:** queue status views read PLAT-05's overlay of cache and queue; a queued photo is the blurred one, and says "queued", never "sent".
- **Done when:** the states show on the loop screens; a journey with the network off then on replays once, its photos included.
- **Stop and ask:** a package outside the allowlist; wording.

### FEAT-05c Photo pick, camera and the blur editor

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** A friend picks a photo from the library or takes one inside the app, checks the blur, and sends it to a piece or a kit. Online only.
- **Paths:** `ios/Packages/Features/Media`, `ios/Packages/FeatureUI/Media` (new); `-fakeCamera` in `DialedDebugHooks`.
- **Depends on:** PLAT-06 (pick, capture, face detection, blur, `BlurredPhoto`); PLAT-04 (the `Outbox` pass-through); API-12c (the photo operations and the limits, `02-api.md`); DES-12, DES-13 (sheets, controls); TEST-05, TEST-08.
- **Steps:**
  1. First PR, interfaces only: "give me a checked photo" for a screen to call, and the photo operations on the `Outbox` protocol, which take a `BlurredPhoto` and nothing else, each with a fake. FEAT-03a and FEAT-06a build against these.
  2. The menu, Take Photo or Choose from Library, with Apple's own camera and picker (round 73, item 10a), and the camera-off state (10c). Round 73's text is on #2143 until its deltas file lands.
  3. W3, the "Check the blur" sheet (10b): tap to blur over PLAT-06's detector. Its copy never claims certainty ("No face found"), and "unavailable" stays its own state. With the blur off, the photo stays in view. Leaving it by Close or a swipe down follows round 73, items 24 and 25.
  4. Sending: one key per photo, minted when it is picked and reused on every retry. The photos go up one at a time, in the order picked. A photo that went up leaves the unsent list; one that failed stays, to send again or take off, with the words of item 10d.
  5. Each of API-12c's refusals in the web's words.
- **Verification:** screen-model tests at the mutation bar on the send order, the keys and each refusal; a journey that picks a photo added with `simctl addmedia` and one that takes `-fakeCamera`'s; the accessibility audit on each state, camera off and "No face found" included; a check on a device that the real camera's photo arrives blurred.
- **Done when:** a photo from each source reaches a piece and a kit; a retry after a dropped connection stores one photo; only a `BlurredPhoto` reaches an upload.
- **Stop and ask:** a package outside the allowlist (D-259); wording round 73 does not give.

### FEAT-06a Kit and verdict, online

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** From a run, a friend attaches a kit with up to four photos, gives a verdict and sees Noted.
- **Paths:** `ios/Packages/Features/Log`, `ios/Packages/FeatureUI/Log` (new).
- **Depends on:** FEAT-03a (`ClosetStore`), FEAT-04a (run model), FEAT-05a (image loader); PLAT-04 (the `Outbox` pass-through); the attach and verdict operations in `02-api.md` (API-13a); DES-11, DES-12 (verdict selector, brackets). For the last step alone: API-12c (the kit's photo operations) and FEAT-05c (photo pick and blur editor).
- **Steps:**
  1. The log flow container behind the launcher, the "+ Log a run" button above the tab bar (round 73, item 26). A2 and A3 keep the web's black band as page content, with Back and Close over it (round 73, items 5, 6 and 17).
  2. A2: the run's facts in the black band, the server's prefill, "That's it", the picker filtered by conditions, A2b's category sheet, effort. A kit needs at least one piece. A Health run with no distance asks for it first: the web's `ThisRunCard` with the distance field, and Next, which sends the run and brings up A2 (round 73, items 21 and 27).
  3. A3 and A3b: the five-cell selector with drawn brackets and hue by sign, tags, per-item flags, audience (writable words from `src/lib/contracts/audience.ts`), and Noted with its band line.
  4. Writes go through the `Outbox` pass-through with the phone-made entry id and the key minted at the first tap.
  5. The local notification opens A2 or A3 by the run's state (S-15).
  6. Last, in a PR of its own, so the loop to Noted never waits for it: up to four photos on A2, through FEAT-05c, held on the screen until the kit is attached, as on the web. They go up after the attach, and a failed photo never fails it (round 73, item 10d): the entry stands, and the runner sends the photo again or goes on without it. Taking down a saved one is on D, and FEAT-07a's.
- **Verification:** a journey on the local Worker from a seeded Health-style run to Noted; with step 6, the same with a photo on the kit, and again with the upload failing, which still reaches Noted; the accessibility audit; mutation tests on the flow logic; a refusal keeps every answer given.
- **Done when:** a run reaches Noted; a retry after a dropped connection makes one entry; the kit's photos show on it, and a failed one leaves the entry standing; the Noted line shows a count only when the server gave one.
- **Stop and ask:** any change to the prefill rule (X-09). The launcher and haptics are round 72's items 7a and 7d.

### FEAT-06b Backlog, change pieces and the offline chain

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** The DS2 backlog, changing an entry's pieces after the fact, and the queued chain.
- **Depends on:** FEAT-06a, FEAT-05b, PLAT-05's queue; the entry and backlog operations and offline replay in `02-api.md` (API-13b, API-15b).
- **Steps that carry decisions:** offline the prefill is the last kit worn; the chain is run, attach, verdict, photos, and a failed photo still never fails the attach; change pieces names what a save removes, as the web's save bar does; DS2 on iPhone waits for its ruling.
- **Done when:** the loop completes offline and syncs once; the ledger's FEAT-06b rows are shipped.
- **Stop and ask:** the DS2 ruling.

### FEAT-07a Feed, read-only

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** A friend reads the following feed and Your conditions, opens an entry, can report it through the web, and can delete a photo from their own.
- **Paths:** `ios/Packages/Features/Feed`, `ios/Packages/FeatureUI/Feed` (new).
- **Depends on:** FEAT-02a (hand-off helper, tab slot); FEAT-05a (image loader, `PhotoPager`); the feed, conditions and entry read operations in `02-api.md` (API-13a); PLAT-14. For the last step alone: API-12c (deleting an entry's photo).
- **Steps:**
  1. First PR: `PostCard`.
  2. E1, opening on E2 when the friend follows no one, as on the web. No Useful.
  3. E2 for the saved city, with each state the web has (waiting, no weather, failed with retry, too few runs). With no saved city it hands off to the web (round 73, item 19). Device location is `ios-v1`.
  4. D: photos, run strip, note, kit, tags; no Useful, no share, and no owner action but step 5's. A Report row opens the web's report form for that entry in a browser sheet. The owner-only removal bands are FEAT-08's.
  5. Last, in a PR of its own: on the runner's own entry, the web's Delete photo button on each photo, with its confirm sheet and words (round 73, item 10e). The button shows on any of the runner's own entries the app opens. A `private` entry is not in the feed: its way in is You, then Your runs, which opens the website's list (round 73, item 11), and its photo comes down there.
- **Verification:** a journey against seeded runners: open the feed, open an entry, open Report and see the web form; with step 5, delete one of two photos from the runner's own entry and see the other stay; visibility tests against the seeded Worker (the client filters nothing); accessibility audit.
- **Done when:** every E2 state has a screen; Report reaches the web form for the right entry; Delete photo shows only on the runner's own entry.
- **Stop and ask:** wording round 73 does not give (items 8, 9, 19 and 20). A waiting Health run shows as one line at the top (round 72, item 10g). Also if the web's report form cannot be opened from a URL as it stands (that is a web change).

### FEAT-07b Social actions and people

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Useful, follow, G and H profiles, search, D's owner actions beyond Delete photo, share, and the public kit and profile opened natively for a signed-in runner.
- **Depends on:** FEAT-07a, FEAT-02b (confirm-email sheet), FEAT-08 (report sheet, bands), FEAT-11 (links); the rest of the feed operations in `02-api.md` (API-13b).
- **Steps that carry decisions:** Follow and Unfollow are never optimistic; strangers see no counts; Copy link becomes the share sheet; E2 adds device location with manual city as the fallback (PLAT-15).
- **Done when:** the ledger's FEAT-07b rows are shipped with a journey: follow, Useful, search.
- **Stop and ask:** any wording the web does not already have; a Design ruling for a screen with no iOS board; device location (PLAT-15) before its purpose string is approved.

### FEAT-08 Safety and notifications

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Report and block, the notifications list, the bell, push and its switches.
- **Depends on:** FEAT-02a (toolbar slot); the safety, notification and push-device operations in `02-api.md` (API-14b, API-11b, API-19); PLAT-03b (routing, badge), PLAT-10 (APNs client and registration). Push needs the paid Apple Developer account (organisation enrolment).
- **Steps that carry decisions:** first PR commits the band, bell and push-switches views; the report sheet offers Block on profiles and needs a confirmed email; Unblock is not optimistic; the bell's cap is `src/modules/notifications/bell-cap.ts`'s; the push rules in Design; a journey confirms PLAT-10 reports `healthAuthorized` false after the permission sheet alone and true after the first Health run is read.
- **Done when:** every bell kind has a decided switch state and wording; a removal notice cannot be switched off; the badge equals the unread count; delivery checked on a device.
- **Stop and ask:** wording for `content_hidden`, `content_removed` and `photo_missing`; bell placement (Design).

### FEAT-09a The Call

- **Status:** open. **Cut:** friends. **Phase:** P7.
- **Goal:** The Call tab mirrors what the web's Call shows when the friends build ships.
- **Paths:** `ios/Packages/Features/Call`, `ios/Packages/FeatureUI/Call` (new).
- **Depends on:** FEAT-01, FEAT-02a; the Call operation over `callTabQuery` in `02-api.md` (API-12a); PLAT-14.
- **Steps:**
  1. Read the web's Call as it stands (design 361; `src/routes/call/index.tsx`, `src/modules/call/screen/`): below the threshold the ladder (C0b), above it the Call with its evidence (C0). The ask (day and time) is `src/modules/call/ask/`'s.
  2. Build the view from the operation's answer. The layout is the web's; the hour uses the system time picker (round 73, items 7 and 18). The threshold and the words are the server's, never typed in Swift (`CALL_VERDICT_THRESHOLD` in `src/lib/contracts/profile.ts`).
  3. Each change to the web's Call between now and the friends build is a change here.
- **Verification:** a journey with a seeded account below and one above the threshold; accessibility audit.
- **Done when:** both states match the web's content for the same seeded account.
- **Stop and ask:** a Call feature the web has not shipped.

### FEAT-09b Onboarding and settings

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Native onboarding (O1, O3, P2.5, P3), settings and account pages, theme, export request and account deletion; web-only rows open the browser.
- **Depends on:** FEAT-02b (gates), FEAT-03b (closet writes, bulk paste for P2.5); the onboarding and account operations in `02-api.md` (API-12b, API-11b); PLAT-04 (Health permission in P3), PLAT-15 (location in O1).
- **Steps that carry decisions:** P3 offers the Health permission first, and the Strava row opens the web; How you run is O1 as a settings page; the export request is native, the download is the web's; delete account reauthenticates (password, or Apple or Google for those accounts) and leads to Leaving; legal, open source, How it works, takedown, Connections and API tokens rows open the browser.
- **Done when:** onboarding clears only after P3; each web-only row opens the ledger's path; a delete-account journey passes.
- **Stop and ask:** the P3 ruling; location and Health purpose strings.

### FEAT-10 Offline end to end

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Airplane-mode journeys over the whole loop pass, including refusals on replay.
- **Depends on:** FEAT-04b, FEAT-05b, FEAT-06b; PLAT-05; offline replay in `02-api.md` (API-15b).
- **Steps that carry decisions:** replay cases: a deleted or retired piece, terms moved, unconfirmed email, expired session, duplicate run, a web edit of the same entry; each ends in the X-09 outcome; the one-time "kept as a draft" notice.
- **Done when:** each replay case ends in a defined outcome with no lost input; outbox property tests stay at the mutation bar.
- **Stop and ask:** a replay case X-09 does not answer.

### FEAT-11 Links and hand-offs

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Every link opens the right place, natively when the runner is signed in.
- **Depends on:** FEAT-02b, FEAT-07b, FEAT-09b; PLAT-11 (universal links), the association file served by the API (API-20, `02-api.md`). Needs the paid Apple Developer account (organisation enrolment).
- **Steps that carry decisions:** the router takes `/kit/$entryId`, `/@handle`, `/join` and push targets; email-link landings (verify, reset, unsubscribe, confirm access, deletion) open the browser; "Open in" receives files; outbound share uses the share sheet; a script checks the association file. The hand-off helper is FEAT-02a's.
- **Done when:** each link opens native when signed in and the web page otherwise, tested on a device.
- **Stop and ask:** a link the router cannot place.

### FEAT-12 Quality sweep and App Store submission

- **Status:** open. **Cut:** ios-v1. **Phase:** P8.
- **Goal:** Every native screen is right under Dynamic Type, VoiceOver and Reduce Motion, and the app has what an App Store submission needs.
- **Depends on:** FEAT-10, FEAT-11; PLAT-07a and PLAT-07b (Sentry and MetricKit); the release pipeline built for TestFlight (REPO-11, PLAT-12a). The friends screens already get their accessibility tiers per PR and the owner's VoiceOver pass in the proof slice (TEST-09).
- **Steps:**
  1. Sweep every native row at the largest Dynamic Type size, with VoiceOver and with Reduce Motion; fix design conformance (`07-design.md`).
  2. Confirm crash and performance telemetry on every screen, scrubbed (D-261).
  3. Check the app has each of these, as product requirements:
     - deleting the account from inside the app (FEAT-09b); see [offering account deletion in your app](https://developer.apple.com/support/offering-account-deletion-in-your-app);
     - reporting content and blocking a runner from inside the app (FEAT-08);
     - Sign in with Apple beside Google sign-in (FEAT-02b, B-05);
     - the privacy policy and terms reachable from the app and given in App Store Connect;
     - App privacy details that match what the app sends, including the Health rule ([App privacy details](https://developer.apple.com/app-store/app-privacy-details/));
     - a privacy manifest ([privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files));
     - a purpose string for each permission the app asks for: Health, camera, location ([HealthKit](https://developer.apple.com/documentation/healthkit));
     - system chrome that follows the [Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/).
  4. Read the [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) before submitting and bring any gap to the owner.
- **Verification:** accessibility transcripts for every screen; the requirements list checked in the PR.
- **Done when:** the ledger shows every native row shipped; the audit is clean; each requirement above is met.
- **Stop and ask:** every purpose string and store text (wording); findings that need a Design ruling; anything found in step 4.
