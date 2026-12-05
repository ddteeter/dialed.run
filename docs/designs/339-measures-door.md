# Design: 339 a measure's text comes from the measures door (`dialed/measures-door`)

## Problem

A runner picks units, and `src/lib/contracts/measures.ts` draws each measure
in them and says it in words. A component that converts a stored value
itself, types a unit beside a number, or draws a formatter's text with no
spoken form skips one or both, and nothing fails: the value is still a number
with a unit after it. #92 (wind in km/h for everyone), #349 (closet ranges in
Celsius under a bare °), #681 (mileage in km), #770 (a "Distance (km)" label)
and #616 (measures drawn and never said) were each that. Nothing reads app
code for it: tests pin the formatters, and a screen-reader transcript records
whatever a screen said the first time (#1581, under #1565).

## Approach

A typed lint rule, `eslint/measures-door.ts`, registered beside
`dialed/r2-delete-keys`. The door is two files: `lib/contracts/measures.ts`
(a measure's text, as `{ shown, said }`) and `lib/contracts/temperature.ts`
(conversion). Everywhere else under `src/` it reports five ways of building a
measure by hand:

- **A. A stored value handled by hand.** A stored value is a number whose
  name ends in its unit: `tempC`, `windKph`, `mileageM`, `precipMm`. Reported
  when it is multiplied or divided, rounded (`Math.round`, `.toFixed`), or
  reaches text (a template, `String()`, JSX, `+ "…"`) through arithmetic, a
  fallback or a branch. Handing it to a function, comparing it, adding or
  subtracting in stored units, and a `Math.floor` into a band are not (#92,
  #349, #681).
- **B. A conversion constant**: 1609.34, 3.28084, 1.8, `9 / 5`.
- **C. A unit mark typed as text**: `°`, `mi`, `km`, `mph`, `km/h`, `ft`,
  `% hum`, in either case, in a string, a template's text or JSX text (#681,
  #770, #616). Two shapes pass: a string that is only a unit's key (`"km"`),
  and a value in a table keyed by unit that carries its own key's mark
  (`{ km: "Distance (km)", mi: "Distance (mi)" }`, #770's fix).
- **D. A unit's key printed as its mark**: an expression of type
  `DistanceUnit` or `TempUnit` in text, `${units.distance}` or
  `units.temp.toUpperCase()` (how #616's "41°F" was built).
- **E. A drawn-only formatter** called outside the door: `formatDistance`,
  `formatWind`, `formatPace`, `formatDuration`, `formatTempRange`,
  `bandLabel`. A component takes a pair (`measuredLine`, `bandForms`,
  `worksAtForms`, `distanceForms`). `formatTemp` stays: a single temperature
  is said as drawn (Round 53 · 162.3).

The message names the door function to use, or the opt-out on the line
before:

    // measures-door -- <why this is not a measure on a page, 20 characters or more>

A marker before nothing the rule holds is reported, as `batch-unguarded`'s
is. The mark list is the door's: a test draws every measure in both units and
fails on a mark the rule does not know.

**Why a rule and not the scan #1581 names, or a type.** Each was measured
read-only on main at `30c5ac6c3`:

| mechanism                                                   | reported | real | of the five fixes, caught |
| ----------------------------------------------------------- | -------- | ---- | ------------------------- |
| a text scan: unit literals, `/ 1000`, a raw field in a page | 42       | 1    | 5                         |
| branded `Celsius` and `Metres`                              | 0        | 0    | 0                         |
| this rule                                                   | 29       | 7    | 5                         |

The scan's 42 are mostly unit keys (`z.enum(["mi", "km"])`), unit-keyed
tables and column names, and it misses the sites that draw a distance with
no spoken form. A brand is still a number: `Math.round(windKph)`,
`mileageM / 1000` and a template all compile, and about 1,480 numbers in the
tests would need a cast. A `no-restricted-syntax` group can say A, B, C and
E, and D only by a name (one more report, a time word named `unit` in
`lib/dates.ts`); it cannot ask the table's own mark, and its opt-out is a
whole file in `eslint.config.js`.

**The 29 reports.** Seven are real, twenty are right today and built by hand,
two are not measures:

| site (under `src/`)                                                                                                                                                                                               | what happens                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules/runs/components/RunDetail.tsx:63`; `modules/closet/components/GarmentDetail.tsx:368`, `ClosetGrid.tsx:225`; `modules/closet/public-rotation.ts:84`; `modules/runs/garmin/components/GarminImport.tsx:84` | **Drawn, never said.** "6.2 mi" and "412 mi logged" are read as typed (R's and garment detail's transcripts hold `#.# mi` and `# mi logged`), and Garmin's spoken label keeps "mi". #1124's first row, on screens it did not list. Each takes the door's new `distanceForms` (PR 1) |
| `modules/feed/posted.ts:147`                                                                                                                                                                                      | **Drawn, never said.** W1's subject line, "Thu Nov 12 · 6.2mi". It gains a said form beside it (PR 1)                                                                                                                                                                               |
| `lib/contracts/profile.ts:118`                                                                                                                                                                                    | **"Sweating in a t-shirt at 40°"** is drawn to a runner on Celsius too, beside an offset that does convert. Draws "at 4°" on Celsius (owner, 2026-12-05; PR 1)                                                                                                                      |
| `lib/contracts/profile.ts:66`, `:86`; `lib/contracts/thermal.ts:227`–`:229`                                                                                                                                       | Converters outside the door. `thermalOffset` and `thermalOffsetLabel` move to `temperature.ts`, and thermal's `formatTempRange` to `measures.ts` beside its one caller, so `thermal.ts`, where #349 was, is held to the rule                                                        |
| `modules/feed/consensus/components/CallLadder.tsx:237`; `modules/runs/components/SetConditionsSheet.tsx:233` (C and D)                                                                                            | The axis floor cut out of a band's label, and "°F" built from the key. `formatTemp` of the band's floor; the door's new `tempUnitMark`                                                                                                                                              |
| `modules/feed/public-web/public-kit.ts:184`; `modules/runs/imports/components/ParsedCard.tsx:235`; `GarminImport.tsx:82`; `modules/feed/consensus/components/ConditionsTab.tsx:317`                               | Each has its said twin beside it. The pair comes from `measuredLine`, or the door's new `rangeForms`                                                                                                                                                                                |
| `modules/runs/parsers/shared.ts:100`                                                                                                                                                                              | Not a reading: the sphere's radius. Named as the constant it is, `EARTH_RADIUS_M`                                                                                                                                                                                                   |
| `modules/account/export-build/export-sheets.ts:168`, `:256`, `:261`, `:271`                                                                                                                                       | opt-out: the export writes stored units and says which                                                                                                                                                                                                                              |
| `modules/call/replay/synthetic.ts:202`, `:210`, `:225`, `:241`                                                                                                                                                    | opt-out: a replay persona's description, in stored degrees                                                                                                                                                                                                                          |
| `lib/place-name.ts:50`                                                                                                                                                                                            | opt-out: "MI" is Michigan                                                                                                                                                                                                                                                           |

Not covered: a stored value renamed without its suffix is seen only where a
mark or a unit key is printed beside it; a unit carried as a `string`
(`PublicStat.unit`) is not followed, which hides one more drawn-only distance,
`modules/feed/public-web/components/PublicProfile.tsx:182`, fixed with the
others (with the public kit's distance stat, which shares its field); a pair
whose `said` half is never rendered; which temperature a line leads with
(#92's other half), which is a board reading; and words (`miles`), where
`counted-plurals` already holds a number before a plural.

**Two PRs, fixes first (owner, 2026-12-05).** PR 1 fixes the real sites on
their own tests: `distanceForms` and `distanceUnitSaid` in the door, the
seven spoken forms, and the calibration answer stored as a temperature and
drawn by `thermalAnswer`. PR 2 adds the rule, the two moves, the safe
rewrites and the nine opt-outs, and lands green.

## Contract touches

- Schema changes, route files, bindings, queues, crons: **none**.
- **Human-managed, granted by the owner (2026-12-05), PR 2:**
  `eslint.config.js` (the import, the registration and
  `"dialed/measures-door": "error"`, as #1525 added its rule), and the new
  `eslint/measures-door.ts`. Nothing in `guardrails.config.json`,
  `stryker.conf.json` or `test/architecture/`.
- `.claude/rules/ui.md` gains the rule. Design 305's "No general check" line
  keeps #1124 for its other rows; its measures now have one.
- Screens: one drawn line changes, O1's and Settings' warm answer on Celsius
  ("at 4°"). Eight lines gain a spoken form (R's distance, garment detail's
  and the closet tile's mileage, /@handle's rotation and rows, the public
  kit's distance, Garmin's rows, W1's subject line).
- The push gate mutates each changed file whole: about 15 in PR 1, about 20
  in PR 2.

## Test plan

- **PR 1.** `test/lib/measures.test.ts` (worker): `distanceForms` to a tenth
  and whole, "1 mile" and "1.0 miles"; `distanceUnitSaid`; `thermalAnswer`
  in both units. Dom tests (ui) for each spoken form, drawn and said apart,
  and for the warm answer moving with the unit. The transcripts they change
  are regenerated (R, garment detail, O1).
- **PR 2.** `test/eslint/measures-door.node.test.ts` (vitest, `node`
  project), probes typed in the real program as `r2-delete-keys.node.test.ts`
  does: a fail for each of A to E in each text position; a pass for a value
  handed to the door, compared, or added in stored units, a tagged `sql`
  template, a unit's key, a unit-keyed table, `formatTemp`, a `className`; a
  table value under the other unit's key; a marker with a short reason; a
  marker on nothing. The mark pin, in the same file: every measure the door
  draws, in both units, holds only marks the rule lists. `tempUnitMark` and
  `rangeForms` in `test/lib/measures.test.ts`; the moved functions keep their
  tests.
- **Replay.** Re-introduce #616 in `ConditionsBlock.tsx` and #92 in
  `VerdictBacklog.tsx`: `npm run lint` fails at the temperature's letter (D),
  `% hum` (C) and `formatWind` (E), and at `Math.round(conditions.windKph)`
  (A). The prototype reported all four, and on each fix's own history it
  reports #92, #349, #681, #770 and #616 at the commit before the fix. On
  main with these fixes it reports nothing.

## Issues

- Closes: #1581 (PR 2).
- Not in scope: #1610 (the raw precip class).

## Decisions (owner, 2026-12-05)

- **The grant** for `eslint.config.js` and `eslint/measures-door.ts`: given.
- **"Sweating in a t-shirt at 40°"** for a runner on Celsius: drawn "at 4°"
  from the door.
- **The said words**: "6.2 miles", "412 miles logged", "1 mile", "10
  kilometres", as #1124 settled "miles" for A1 and A3. The drawn text does
  not change.
- **D and E** are in scope: they are #616's half, and without them a
  re-introduced #616 is caught only by its "% hum".
- **Two PRs**, fixes first.
- **The marker's word**: `measures-door`, after the rule, as
  `batch-unguarded`.
