import type { JSX } from "react";
import { useState } from "react";

import { thermalScale } from "../../../lib/contracts";
import { thermalOffsetLabel } from "../../../lib/contracts/temperature";
import {
  thermalAnswer,
  thermalOffsetSaid,
} from "../../../lib/contracts/measures";
import type { CityLookup } from "../../../lib/contracts/city-lookup";
import type { DistanceUnit, TempUnit } from "../../../lib/contracts";
import {
  Bracketed,
  ChoiceList,
  CityFinder,
  FormErrorSummary,
  FormFailureBand,
  FormStatus,
  Icon,
  Mono,
  PendingLabel,
  SubmitButton,
  inFlight,
  useFormSubmit,
} from "../../../ui";
import type { FieldProps } from "../../../ui";
import { useLoadedState } from "../../../ui/loaded-state";
import { calibrationInput } from "../inputs";
import { chipPlaceName } from "../../../lib/place-name";
import type { Calibration } from "../inputs";
import { calibrationPayload } from "../calibration-start";
import type { CalibrationStart, Place } from "../calibration-start";
import { UNIT_LABELS, UnitFields } from "./UnitFields";

const LABELS = {
  thermalLevel: "Warm or cold",
  cityLabel: "Where you run",
  ...UNIT_LABELS,
};

/**
 * The five answers, keyed by the value they write. Derived from
 * `thermalScale` rather than restated — the +2..−2 mapping reads backwards
 * to about half of people, so it exists once.
 */
const THERMAL_OPTIONS = thermalScale.map((entry) => String(entry.value));

/**
 * The answers' words in whichever unit is selected: the warm end names a
 * temperature, "at 40°" or "at 4°" (#1581), and moves with the unit as
 * the offsets beside it do.
 */
function answerLabels(unit: TempUnit): Record<string, string> {
  return Object.fromEntries(
    thermalScale.map((entry) => [
      String(entry.value),
      thermalAnswer(entry, unit),
    ]),
  );
}

/**
 * `+8°` … `−8°`, in whichever unit is currently selected.
 *
 * **Design's requirement, not decoration**: *"The offset is visible on
 * purpose. You'll see it change as we learn."* Recomputed from the unit
 * rather than stored, so switching to Celsius moves the offsets with it.
 */
function offsetLabels(
  unit: TempUnit,
): Record<string, { shown: string; said: string }> {
  return Object.fromEntries(
    thermalScale.map((entry) => [
      String(entry.value),
      {
        shown: thermalOffsetLabel(entry.value, unit),
        // "plus 8 degrees", not "+8°" read as glyphs (#1124).
        said: thermalOffsetSaid(entry.value, unit),
      },
    ]),
  );
}

type Coordinates = { lat: number; lng: number } | undefined;

/**
 * What the calibration form is handed: where it starts, and the four
 * things it calls.
 */
export type CalibrateFormProps = Readonly<{
  /**
   * Where the form starts: O1 from the locale's guess, Settings › How you
   * run from what is saved (`calibration-start.ts`).
   */
  start: CalibrationStart;
  /**
   * Asks the browser where the runner is. Resolves to nothing when the
   * permission is denied — a refusal is an answer, not an error, so it
   * never reaches the failure band.
   */
  locate: () => Promise<Coordinates>;
  /**
   * Find (round 26 #12): resolves a typed city to one place, when the
   * runner asks — the provider resolves a label, it does not suggest as
   * you type. Nothing is saved until Use this.
   */
  lookUpCity: LookUpCity;
  saveCalibration: (input: { data: Calibration }) => Promise<unknown>;
  /**
   * Where the form goes once saved. A prop rather than a `navigate`
   * inside the action, because the contract is announce-*then*-move
   * (R-44). It returns the navigation, so Save keeps working until the
   * page has gone (#1254).
   */
  onSaved: () => void | Promise<void>;
}>;

/**
 * Screen O1 — "one question does the calibration" — with round 22's
 * answer for the location step (item 19).
 *
 * **Only the first question is required.** A denied geolocation permission
 * must not block onboarding (requirement 1), so the city is picked, typed,
 * located or left blank, and the units default from the locale. Someone
 * can finish having answered one thing, which is the two-tap target.
 *
 * **Settings › How you run asks it again** (#1134), starting on what is
 * saved, and sends back only what the runner changed.
 */
export function CalibrateForm({
  start,
  locate,
  lookUpCity,
  saveCalibration,
  onSaved,
}: CalibrateFormProps): JSX.Element {
  // The saved answer and place in settings; none on O1.
  // Each follows what the page loads (#2285): a page kept from an
  // earlier visit shows first, and what is saved now arrives after it.
  const [thermalLevel, setThermalLevel] = useLoadedState(
    start.thermalLevel?.toString(),
  );
  const [typed, setTyped] = useState("");
  const [place, setPlace] = useLoadedState(start.place);
  const [tempUnit, setTempUnit] = useLoadedState<TempUnit>(start.units.temp);
  const [distanceUnit, setDistanceUnit] = useLoadedState<DistanceUnit>(
    start.units.distance,
  );

  const form = useFormSubmit({
    carry: "page",
    schema: calibrationInput(),
    action: async (values) => saveCalibration({ data: values }),
    onSuccess: onSaved,
    successMessage: "Calibrated.",
    labels: LABELS,
  });

  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit(
          calibrationPayload(start, {
            thermalLevel,
            typed,
            place,
            tempUnit,
            distanceUnit,
          }),
        );
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />

      <ChoiceList
        name="thermalLevel"
        legend="Compared to people you run with, do you run warm or cold?"
        legendStep="question"
        options={THERMAL_OPTIONS}
        optionLabels={answerLabels(tempUnit)}
        optionNotes={offsetLabels(tempUnit)}
        hint="The Call uses this when it picks your kit. You can change it anytime."
        value={thermalLevel}
        field={form.field}
        onChange={setThermalLevel}
        error={form.fieldErrors.thermalLevel}
      />

      <WhereYouRun
        typed={typed}
        onTyped={setTyped}
        place={place}
        onPlace={setPlace}
        locate={locate}
        lookUpCity={lookUpCity}
        formField={{
          field: form.field,
          error: form.fieldErrors.cityLabel,
          focusField: form.focusField,
          announce: form.announce,
          saying: form.status,
          clearError: () => {
            form.markField("cityLabel", undefined);
          },
        }}
      />

      <UnitFields
        tempUnit={tempUnit}
        distanceUnit={distanceUnit}
        onTempUnit={setTempUnit}
        onDistanceUnit={setDistanceUnit}
        field={form.field}
        errors={form.fieldErrors}
      />

      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        // O1 goes on to the next step, so "Next", as the Onboarding board's
        // O1 draws it (#1113); the settings sub-page's is a Save like every
        // other sub-page's.
        label={start.from === "profile" ? "Save" : "Next"}
        pendingLabel="Saving"
        pending={form.pending}
      />
    </form>
  );
}

type LookUpCity = (input: { data: { label: string } }) => Promise<CityLookup>;

/**
 * The three pieces of `useFormSubmit` a single field needs, travelling
 * together rather than as three separate props — `field`, `error` and
 * `focusField` are always read from the same form and always passed as a
 * set, here and on every other field in this screen.
 */
interface FieldBinding {
  field: (name: string) => FieldProps;
  error: string | undefined;
  /**
  The form's own "focus this field", for the denied path.
  */
  focusField: (name: string) => void;
  /**
  The screen's one status region, for what Find says.
  */
  announce: (status: string) => void;
  /**
  What that region is saying now, so a sentence Find draws is heard once
  (#1123).
  */
  saying: string | undefined;
  /**
  Takes the form's message off the field, once Find has an answer.
  */
  clearError: () => void;
}

/**
 * O1's location step (round 22, item 19; round 26 #12): the field and
 * Find, then "Weather for {resolved}", then Use this makes the chip and
 * the field goes; the chip's "×" brings the field back empty (R55·228
 * (d) dropped "Change city"). "Use my location" is a text button under
 * the field: in flight it breathes; granted → chip; denied → focus to the
 * field, and under the button the line "We couldn't get your location. Type your city
 * instead." (not yellow), until a city is typed.
 */
function WhereYouRun({
  typed,
  onTyped,
  place,
  onPlace,
  locate,
  lookUpCity,
  formField,
}: Readonly<{
  typed: string;
  onTyped: (value: string) => void;
  place: Place | undefined;
  onPlace: (place: Place | undefined) => void;
  locate: () => Promise<Coordinates>;
  lookUpCity: LookUpCity;
  formField: FieldBinding;
}>): JSX.Element {
  const { field, error, focusField, announce, saying, clearError } = formField;
  const [isLocating, setIsLocating] = useState(false);
  const [isDenied, setIsDenied] = useState(false);

  async function askForLocation(): Promise<void> {
    if (isLocating) return;
    setIsLocating(true);
    setIsDenied(false);
    let at: Coordinates;
    try {
      at = await locate();
    } catch {
      // `locate` promises never to reject, but a browser with no
      // geolocation at all throws before it can keep that promise — and a
      // throw here would leave the button breathing forever. No
      // coordinates is the answer either way.
    }
    setIsLocating(false);
    if (at === undefined) {
      setIsDenied(true);
      focusField("cityLabel");
    } else {
      onPlace(at);
    }
  }

  if (place !== undefined) {
    return (
      <CityChip
        place={place}
        onChange={() => {
          onTyped("");
          onPlace(undefined);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <CityFinder
        name="cityLabel"
        label={LABELS.cityLabel}
        value={typed}
        onChange={(value) => {
          // Typing a city answers the denied line (R55·228 (b)).
          setIsDenied(false);
          onTyped(value);
        }}
        field={field}
        error={error}
        lookUp={async (input) => {
          const answer = await lookUpCity(input);
          // "Press Find" has been done once Find has a place to offer, so
          // the form's message goes (R55·228 (a)).
          if (answer.kind === "found") clearError();
          return answer;
        }}
        onUse={(found) => {
          onPlace({
            label: found.address,
            lat: found.lat,
            lng: found.lng,
            stamp: found.stamp,
          });
        }}
        announce={announce}
        saying={saying}
      />
      <button
        type="button"
        {...inFlight(isLocating)}
        onClick={() => {
          void askForLocation();
        }}
        className="target cursor-pointer self-start border-none bg-transparent p-0 text-body font-semibold text-ink underline underline-offset-4"
      >
        <PendingLabel
          label="Use my location"
          pendingLabel="Use my location"
          pending={isLocating}
          // Flush with the column's left edge, as the field over it is
          // (#630 F-08).
          align="start"
        />
      </button>
      {isDenied ? (
        // Not yellow: nothing is wrong with the form. It is a fact about
        // the device, and the field is the way on. Under the action it
        // answers (R55·228 (b)).
        <p className="m-0 text-small text-quiet">
          We couldn&rsquo;t get your location. Type your city instead.
        </p>
      ) : undefined}
    </div>
  );
}

/**
 * What is saved, as round 26's O1 draws it and R55·228 rules it: the
 * place as city, region and country (`chipPlaceName`), uppercased (in CSS,
 * so the accessible name stays in normal case), on a teal chip one line
 * tall at the field's height that truncates at its end, and its "×" the
 * one way out, which brings the field back empty. The browser's
 * coordinates, when that is all there is, read as a measured value.
 */
function CityChip({
  place,
  onChange,
}: Readonly<{ place: Place; onChange: () => void }>): JSX.Element {
  const name =
    place.label === undefined ? "your location" : chipPlaceName(place.label);
  return (
    <div className="flex flex-col items-start gap-2">
      <span className="text-label">
        <Mono step="sm">{LABELS.cityLabel}</Mono>
      </span>
      <div
        data-part="city-chip"
        className="flex min-h-field max-w-full items-center gap-2 rounded-pill bg-teal pl-4 text-accent-ink"
      >
        {place.label === undefined ? (
          <Bracketed className="truncate">{`${place.lat.toFixed(2)}, ${place.lng.toFixed(2)}`}</Bracketed>
        ) : (
          <Mono step="sm" className="truncate">
            {name}
          </Mono>
        )}
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={onChange}
          className="target flex shrink-0 cursor-pointer items-center justify-center border-none bg-transparent p-0 text-accent-ink"
        >
          <Icon name="close" size={16} />
        </button>
      </div>
    </div>
  );
}
