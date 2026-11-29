# Design: 294 Settings › How you run is a settings sub-page

## Problem

U1's How you run row opens onboarding's O1 itself (#1134, SHELL-01): no
tab bar or back link, "STEP 2 OF 3", "Start running", nothing selected,
units from the browser's locale and an empty place. Its Save sends every
field, so a Celsius runner gets °F back, and then lands in
`/onboarding/taplist`. The row's value also reads "Currently About
average" (SHELL-03). U1 draws "Currently average".

## Approach

- **A third section on the existing sub-page route.** `calibration` joins
  `SETTINGS_SECTIONS` (`route-decisions.ts`). Settings' row links to
  `/onboarding/settings/calibration`, which already has the tab bar, the
  bell and "‹ Settings" (`SettingsSubPage`), and an unknown section is
  still X1. The section is titled "How you run", after the row. No new
  route file. `$section.tsx` passes in three more things: the save, Find,
  and `geolocate`.
- **`CalibrateForm` takes where it starts.** It gets a `start` prop:
  `{ from: "locale", units }` for O1, and
  `{ from: "profile", units, thermalLevel, place }` for settings. A pure
  `calibrationPayload(start, state)` builds what is sent:
  - O1 sends everything, as it does today, because a new runner's units
    come from the locale and have to be stored.
  - From the profile it sends the thermal answer (required), plus the
    units only if they differ from the saved ones, and the place only if
    the runner changed it. `saveCalibration` already leaves a column that
    is not sent alone (Drizzle drops `undefined` from `set`, and the place
    is written only when part of it arrived).
  - The saved answer is preselected and the saved place shows as the chip.
    The button reads "Save" / "Saving", as on every sub-page.
- **The place comes with the settings read.** `CurrentSettings` gains
  `place: { label, lat, lng } | undefined`, from the same `user_profiles`
  row `currentSettings` already reads. There is no new query.
- **The return.** On a save, the settings section goes to
  `/onboarding/settings` (announce, then move: `onSaved`). O1 still goes
  on to the taplist.
- **SHELL-03.** `thermalScale` gains a `short` word per option, and the
  row reads `Currently {short}, {offset} offset`. The words wait on the
  owner (Open questions). Until then I build with my proposal, marked as
  a guess.

## Contract touches

- Schema changes needed: **none** (`city_label`, `lat` and `lng` exist).
- New route files: **none**. `$section.tsx` gains its props, and
  `calibrate.tsx` passes `start`.
- New bindings/queues/crons: **none**.
- Screens: U1 (the row and its sub-page) and O1 (unchanged in behaviour).

## Test plan

- `calibrate-form.dom.test.tsx` (vitest ui). From the profile: the saved
  answer is checked, the units are the saved ones, and the chip shows the
  saved place. Saving without touching the units or the place sends
  neither. Changing °C to °F sends only `tempUnit`. The button reads
  "Save". O1 still sends the locale units, and reads "Start running".
- `calibration-payload` cases in the same file, for the unchanged, changed
  and cleared place.
- `profile.test.ts` (vitest worker): a recalibration with no units keeps
  the stored `c`/`km`. `currentSettings` returns the stored place.
- `route-decisions.test.ts`: `calibration` is a known section.
- `settings.dom.test.tsx`: the row links to the sub-page, with the short
  word.
- A Playwright check of the return target in the existing onboarding
  journey (`e2e/onboarding/onboarding.journey.spec.ts`): from Settings,
  save, and you are back on Settings with the units unchanged. It needs
  the router and a real session, which vitest cannot give.

## Issues

- Closes: #1134.
- Opens: none so far.

## Open questions

- **SHELL-03 wording (asked through the coordinator).** Proposed: Always
  freezing → "very cold", Run a little cold → "a little cold", About
  average → "average" (drawn), Run a little warm → "a little warm",
  Sweating in a t-shirt at 40° → "very warm".
- **A guess I'm building on: clearing the place.** Removing the chip and
  saving with the field blank keeps the stored place, as O1 does today. A
  real "forget my place" would be a new control, so it is not in this
  lane.
- **A guess I'm building on: "Calibrated."** It stays the save's status
  line in both modes, so there is no new sentence.
