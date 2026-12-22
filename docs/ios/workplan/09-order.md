# iOS plan: order

The order the packages are built in, the friends cut as one list, and what
waits on the owner. `docs/ios/README.md` is the index. Each package is
defined in the file for its area (`02-api.md` to `08-screens.md`); this file
only orders them.

Waves run three build lanes and a docs lane, and a coordinator
writes each lane's brief at dispatch from the package's issue and its
section here (skill `coordinating-a-wave`). So this file gives dependencies,
not a calendar.

## Two rules

1. **Gates before Swift** (D-258). GR-13 lands before any package that writes
   Swift, apart from the skeleton GR-13 is tested on (PLAT-01, TEST-01,
   TEST-02). The skeleton is the only Swift written before the gates run,
   and it does not merge to main until GR-13's stop and commit gates run on
   it: in one PR with GR-13, or after GR-13 lands on a one-package skeleton.
   REPO-08's first jobs land in the same series, because GR-13's ci rung
   runs in that workflow.
2. **Friends first** (D-251). In every lane, a package in the friends cut
   goes before an `ios-v1` package.

## What already exists

- The read API on main: `src/modules/api/`, `GET /v1/meta`, the pieces reads
  for personal API tokens.
- Built and unmerged: the session frame, the parity gate, bearer sign-in,
  sign-out and `GET /v1/session`, and the placement scope (API-04, API-05b,
  API-06a, API-08a); the OpenAPI assembler, its tests and a first HTTP
  acceptance driver (API-07a–c, #1039's first phase).
- The Swift pack, in guardrails-core since 0.21.0. This repo pins a later
  release and has not turned the Swift stack on.
- Nothing under `ios/`.

## The order

### Step 1: three tracks that do not touch each other

| track       | packages, in order                                                                                                                                              | waits on                                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| API         | merge the two branches; API-06a's route handlers; API-10; API-12a; API-15a with API-14a; API-13a; API-12c; API-11a; TEST-07; API-07d; API-09b; API-06b          | two open questions for API-10 (`00-decisions.md`, Open); the schema stop for API-15a; workflow and binding grants |
| Swift gates | in the guardrails repo: GR-21, GR-22, GR-25, GR-26, GR-16. Here: REPO-01, REPO-03, REPO-07, PLAT-01, TEST-01, TEST-02, REPO-08, GR-13, then GR-18's enable step | grants for `guardrails.config.json` and the workflow; REPO-07's approval; a macOS runner                          |
| Design      | DES-03 (round iOS-1), DES-04                                                                                                                                    | the round                                                                                                         |

In the Swift gates track, PLAT-01, TEST-01 and TEST-02 are written before
GR-13 but merge only under its gates, as rule 1 says.

The API track is the longest. The friends loop needs session operations for
the closet, add by link, the Health run, the kit, the verdict, photos, the Call
and the feed, and none of the writes exists yet.

### Step 2: the loop, the design system, the platform (after GR-13)

At most two lanes use a simulator at once until REPO-05 has measured the
machine.

- **Repo and agent loop:** REPO-04, REPO-05, TEST-03, REPO-13, TEST-04,
  TEST-05, REPO-09, REPO-06, TEST-08, TEST-11, TEST-12, TEST-13.
- **Design system:** DES-05; then DES-06 to DES-09; DES-10 and DES-11;
  DES-12; DES-13 (needs round iOS-1's rulings); DES-14; TEST-06. DES-15
  (round iOS-2) goes out with the questions the build raises.
- **Platform:** PLAT-13 (after REPO-09 and API-10), PLAT-14; GR-27 and then
  GR-17, so mutation gates before the feature lanes start; PLAT-02,
  PLAT-03a, PLAT-04 with its device proof, PLAT-06 (after API-12c), TEST-10,
  PLAT-07a.

PLAT-04's device proof is the largest product risk in the plan: whether the
app reliably notices a finished run. Run it as soon as PLAT-13 exists.

### Step 3: the proof slice

TEST-09: sign in and the closet list, built through every test tier once and
reviewed by the owner on a phone. It is the first PR of FEAT-02a and
FEAT-03a, not a throwaway.

### Step 4: the TestFlight pipeline

PLAT-09a, GR-20, REPO-11, DES-16a, PLAT-12a. All need the paid Apple
Developer account (organisation enrolment).

### Step 5: the friends features

FEAT-01; then FEAT-02a, FEAT-03a, FEAT-05a and FEAT-05c (each lands its
interface first); then FEAT-04a, FEAT-06a, FEAT-07a and FEAT-09a.

Photos run beside the loop and join at the end. In FEAT-03a, FEAT-06a and FEAT-07a they are
the last step, in a PR of its own, so the rest of each is built, tested and put on
a phone while API-12c, PLAT-06 and FEAT-05c are still going. The friends build
needs all of it before it goes out.

### After the friends build: `ios-v1`

Planned again when the friends build is out. By theme:

| theme                        | packages                                                    |
| ---------------------------- | ----------------------------------------------------------- |
| Native sign-up, more sign-in | API-08b, API-16, API-17, API-01, API-18, PLAT-09b, FEAT-02b |
| Push                         | API-02, API-19, PLAT-03b, PLAT-10, FEAT-08                  |
| Offline logging              | API-15b, PLAT-05, PLAT-08, FEAT-05b, FEAT-06b, FEAT-10      |
| Links into the app           | API-20, PLAT-11, FEAT-11                                    |
| The rest of the operations   | API-11b, API-12b, API-13b, API-14b                          |
| The rest of the screens      | FEAT-03b, FEAT-04b, FEAT-07b, FEAT-09b, PLAT-15             |
| Telemetry and test depth     | PLAT-07b, TEST-14, #1039's iOS driver                       |
| App Store                    | PLAT-12b, DES-16b, FEAT-12                                  |
| Later or only if needed      | REPO-12, GR-11's remainder, GR-19, GR-23, GR-24             |

## The critical path to TestFlight

REPO-01, REPO-03, REPO-07 → PLAT-01 → TEST-02 → GR-13 → TEST-05 → DES-11 →
DES-12 → DES-13 → TEST-09 → FEAT-02a and FEAT-03a → FEAT-06a → PLAT-12a.

Four things run beside it, and any of them can become the path:

- the API's friends operations, starting with the two open questions for
  API-10;
- photos: API-12c → PLAT-06 → FEAT-05c → the last step of FEAT-03a, FEAT-06a
  and FEAT-07a. They join before PLAT-12a, and the first run to Noted does not wait
  for them;
- round iOS-1 (DES-13 needs its rulings);
- step 4's packages, which need the paid Apple Developer account
  (organisation enrolment).

## The friends cut, in dependency order

1. Built, to merge: API-04, API-05b, API-06a, API-07a–c, API-08a,
   #1039's HTTP driver.
2. API: API-10, API-12a, API-15a, API-14a, API-13a, API-12c, API-11a, TEST-07,
   API-07d, API-09b, API-06b.
3. Gates: GR-21, GR-22, REPO-01, REPO-03, REPO-07, PLAT-01, TEST-01,
   TEST-02, REPO-08, GR-13, GR-18's enable step.
4. Design rounds: DES-03, DES-04, later DES-15.
5. Agent loop: REPO-02, REPO-04, REPO-05, TEST-03, REPO-13, TEST-04,
   TEST-05, REPO-09, REPO-06, TEST-08, TEST-11, TEST-12, TEST-13.
6. Design system: DES-05 to DES-14, TEST-06.
7. Platform: PLAT-13, PLAT-14, GR-25, GR-26, GR-16, GR-27, GR-17, PLAT-02,
   PLAT-03a, PLAT-04, PLAT-06, TEST-10, PLAT-07a.
8. Proof: TEST-09.
9. TestFlight: PLAT-09a, GR-20, REPO-11, DES-16a, PLAT-12a.
10. Features: FEAT-01, FEAT-02a, FEAT-03a, FEAT-05a, FEAT-05c, FEAT-04a,
    FEAT-06a, FEAT-07a, FEAT-09a.

## What waits on the owner

Each package's "Stop and ask" has its own list. These are the ones that
gate a whole step.

| what                                                                                   | gates                                |
| -------------------------------------------------------------------------------------- | ------------------------------------ |
| Where shared operation bodies live now that modules have sub-modules                   | API-10, and every operation after it |
| Whether the app reads the closet through the pieces operations or through its own      | API-10                               |
| The `health` run source and the `external_id` column (contract and schema)             | API-15a                              |
| Grants for `guardrails.config.json`, the iOS workflow and each allowlist entry (D-259) | GR-13, REPO-08                       |
| New bindings for the session and anonymous limiters                                    | API-09b                              |
| The breaking-change and contract-test workflows                                        | API-07d, API-10                      |
| Approval of any new publishing category or never-pattern                               | REPO-07, then PLAT-01                |
| Rulings from round iOS-1                                                               | DES-13, then TEST-09                 |
| The mutation ceilings, and when mutation replaces the coverage floor                   | GR-16, GR-17                         |
| An on-device check on an iPhone with a paired Apple Watch                              | PLAT-04, TEST-10                     |
| A check of the in-app camera on an iPhone                                              | PLAT-06, FEAT-05c                    |
| Review of the proof slice on a phone                                                   | step 5                               |
| An "iOS" view in the Project                                                           | nothing; it makes the work visible   |
