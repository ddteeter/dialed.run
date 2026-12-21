import type { JSX } from "react";
import { useState } from "react";

import type { ManualSky, Units } from "../../../lib/contracts";
import { manualSkies } from "../../../lib/contracts";
import {
  bandForms,
  tempUnitMark,
  UNIT_NAMES,
} from "../../../lib/contracts/measures";
import {
  ChoiceList,
  ControlFailureBand,
  dotted,
  FormErrorSummary,
  FormFailureBand,
  FormStatus,
  inFlight,
  INK_PILL,
  PendingLabel,
  SECONDARY_PILL,
  Sheet,
  Spoken,
  SubmitButton,
  useControlAction,
  useFormSubmit,
} from "../../../ui";
import {
  BAND_OPTIONS,
  SET_CONDITION_BANDS,
  conditionsPickSchema,
  SKY_WORDS,
} from "../run-conditions";

/**
 * The server functions, handed in rather than imported, in their own shape
 * — a component never reaches `../functions` (CLAUDE.md).
 */
export interface ConditionsActions {
  setConditions: (input: {
    data: { runId: string; bandFloorC: number; sky: ManualSky };
  }) => Promise<boolean>;
  retryWeather: (input: { data: { runId: string } }) => Promise<boolean>;
}

/**
 * The state a failed pick or retry leaves true: the run still has no
 * conditions. The word is R's own row ("NO CONDITIONS").
 */
function stillTrue() {
  return "No conditions";
}

interface SetConditionsSheetProps {
  readonly runId: string;
  /**
   * Whether the run has a place to ask the weather about. Without one there
   * is no record to have missed and nothing to try again, so R2b opens at
   * its picks (Round 62 · 354: "R2b without coordinates").
   */
  readonly hasPlace: boolean;
  readonly units: Units;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
  After either lands: the caller reloads the run and closes the sheet.
  */
  readonly onDone: () => Promise<void>;
  readonly actions: ConditionsActions;
}

/**
 * R2b — "No weather saved" (Remaining Screens R2b), opened from run
 * detail's "No conditions · Set ›" and the list's "SET CONDITIONS ›"
 * (round 22). *"A whole-form failure, so it's outlined, not yellow — the
 * fix isn't in the form."*
 *
 * **Set conditions picks, never types** (round 22: *"the runner picks from
 * what R2b offers and never types a number"*): the band and the sky, the
 * two picks round 26 draws. The band is stored as its middle with
 * `source='manual'`, the sky beside it. **Try again** asks the provider
 * once more, and fails as a control does, with the band saying what is
 * still true.
 */
export function SetConditionsSheet(
  props: SetConditionsSheetProps,
): JSX.Element {
  const { runId, hasPlace, units, open, onClose, onDone, actions } = props;
  const [isPicking, setIsPicking] = useState(!hasPlace);
  const retry = useControlAction({
    kicker: stillTrue(),
    action: async () => actions.retryWeather({ data: { runId } }),
    onSuccess: onDone,
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      label={isPicking ? "Set conditions" : "No weather saved"}
    >
      {isPicking ? (
        <SetConditionsForm
          runId={runId}
          units={units}
          actions={actions}
          onDone={onDone}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <FormStatus>{retry.status}</FormStatus>
          {/* P2a-04: "No history for that time" was the board frame's
              caption, not the sheet's; drawn, it was a second kicker over
              the box's own. */}
          <div
            data-slot="weather-unavailable"
            className="flex flex-col items-start gap-3 border border-ink p-4"
          >
            {/* No kicker: the sheet's own title says "No weather saved"
                (R55·173), so the box would say it twice (R58·298). */}
            <p className="m-0 text-body">
              We have no record for that hour. Set the conditions yourself and
              the run still counts.
            </p>
            {/* A sheet's pair (R54·167.1, D-186): the ink pill and the
                hairline pill, each the sheet's width and stacked
                (167.2). They were field-radius rectangles (D1-16). */}
            <div className="flex w-full flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsPicking(true);
                }}
                className={`target ${INK_PILL}`}
              >
                Set conditions
              </button>
              <button
                type="button"
                {...inFlight(retry.pending)}
                onClick={() => {
                  void retry.run();
                }}
                className={`target ${SECONDARY_PILL}`}
              >
                <PendingLabel
                  label="Try again"
                  pendingLabel="Trying"
                  pending={retry.pending}
                />
              </button>
            </div>
          </div>
          <ControlFailureBand
            failure={retry.failure}
            onRetry={retry.retry}
            retryRef={retry.retryRef}
          />
        </div>
      )}
    </Sheet>
  );
}

/**
 * R2b's two picks (round 26, item 2): **How warm**, the twelve 5 °C bands
 * in the runner's unit, three to a row, coldest top-left; and **Sky**.
 * Nothing is preselected — *"a guess we make would look like a reading we
 * took"* — and both are required, each refusal on its own group. The
 * button says the pick once there is one: "Set 41–50° and rain".
 *
 * A form, so it is the Form Contract's: `useFormSubmit`, the schema's
 * sentences, `SubmitButton`, `FormFailureBand`.
 */
function SetConditionsForm({
  runId,
  units,
  actions,
  onDone,
}: Readonly<{
  runId: string;
  units: Units;
  actions: ConditionsActions;
  onDone: () => Promise<void>;
}>): JSX.Element {
  const [band, setBand] = useState("");
  const [sky, setSky] = useState<ManualSky | "">("");
  const form = useFormSubmit({
    carry: "run",
    schema: conditionsPickSchema,
    action: async (values) =>
      actions.setConditions({ data: { runId, ...values } }),
    successMessage: "Conditions set.",
    labels: { bandFloorC: "How warm", sky: "Sky" },
    onSuccess: onDone,
  });
  // Each band drawn "41–50°" and said "41 to 50 degrees" (round 53 ·
  // 162.3), on its radio and in the submit's "Set 41–50° and dry".
  const bands = SET_CONDITION_BANDS.map(
    (floor) => [String(floor), bandForms(floor, units.temp)] as const,
  );
  const bandLabels = Object.fromEntries(
    bands.map(([floor, forms]) => [floor, forms.shown]),
  );
  const bandSaid = Object.fromEntries(
    bands.map(([floor, forms]) => [floor, forms.said]),
  );
  const label =
    band === "" || sky === "" ? (
      "Set conditions"
    ) : (
      <SetLabel
        band={bandForms(Number(band), units.temp)}
        sky={SKY_WORDS[sky].toLowerCase()}
      />
    );

  return (
    <form
      method="post"
      ref={form.formRef}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit({ bandFloorC: band, sky });
      }}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormErrorSummary
        rows={form.summaryRows}
        onFocusField={form.focusField}
        summaryRef={form.summaryRef}
      />
      <p className="m-0 text-small text-label">
        Roughly is fine. This stays on your run and never counts toward anyone
        else&rsquo;s.
      </p>
      {/* Three to a row, coldest top-left (round 26, item 2). A band is a
          measured value, so Plex Mono, at MONO.md, the mixed-case step,
          as R2b draws it (#1135 RUNS-04). */}
      <ChoiceList
        name="bandFloorC"
        // Drawn "How warm · °F", said "How warm, Fahrenheit": the dot a
        // comma and the lone mark its word (#1639's glyph check).
        legend={
          <Spoken
            shown={dotted("How warm", tempUnitMark(units.temp)).shown}
            said={dotted("How warm", UNIT_NAMES.temp[units.temp]).said}
          />
        }
        layout="chip-grid"
        options={BAND_OPTIONS}
        optionLabels={bandLabels}
        optionSaid={bandSaid}
        optionStep="md"
        value={band}
        field={form.field}
        onChange={setBand}
        error={form.fieldErrors.bandFloorC}
      />
      <ChoiceList
        name="sky"
        legend="Sky"
        layout="chips"
        options={manualSkies}
        optionLabels={SKY_WORDS}
        value={sky}
        field={form.field}
        onChange={setSky}
        error={form.fieldErrors.sky}
      />
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label={label}
        pendingLabel="Setting"
        pending={form.pending}
      />
    </form>
  );
}

/**
The submit once both are picked: "Set 41–50° and dry", said "Set 41 to 50 degrees and dry".
*/
function SetLabel({
  band,
  sky,
}: Readonly<{
  band: { shown: string; said: string };
  sky: string;
}>): JSX.Element {
  return (
    <Spoken
      shown={`Set ${band.shown} and ${sky}`}
      said={`Set ${band.said} and ${sky}`}
    />
  );
}
