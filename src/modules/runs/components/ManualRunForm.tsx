import { useState } from "react";
import type { z } from "zod";

import { useLeaveChanged } from "../../../lib/browser/use-leave-changed";
import type { DistanceUnit, effortSchema } from "../../../lib/contracts";
import { effortWords } from "../../../lib/contracts/runs";
import { metresPer, unitNames } from "../../../lib/contracts/measures";
import { isOneOf } from "../../../lib/narrow";
import {
  FlowStep,
  FormErrorSummary,
  FormFailureBand,
  FormField,
  FormStatus,
  LOG_FLOW,
  Select,
  Spoken,
  SubmitButton,
  TextField,
  ToggleField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../ui";
import { manualRunInput } from "../inputs";

type Effort = z.infer<ReturnType<typeof effortSchema>>;

const EFFORTS: readonly Effort[] = ["easy", "steady", "workout", "race"];

function isEffort(value: string): value is Effort {
  return isOneOf(EFFORTS, value);
}

/**
 * `datetime-local` gives a string with no zone; the schema wants epoch
 * seconds. An empty or unparseable value becomes NaN, which the schema
 * rejects with its own sentence — so there is no hand-written client rule
 * here, which the contract forbids outright.
 */
function toEpochSeconds(localDateTime: string): number {
  return Math.floor(new Date(localDateTime).getTime() / 1000);
}

/**
 * The labels are keyed by *schema field* and worded in *input units*. The
 * schema holds seconds and metres; the inputs take minutes and the runner's
 * own distance unit, and `toSeconds`/`toMetres` convert on submit.
 *
 * Don't rename the keys to match the labels: `useFormSubmit` finds a field
 * and its error by `name`, so the DOM name has to be the schema's key. The
 * schema's error messages are what the user reads, so they are worded in
 * the input's units ("How many minutes did it take?").
 */
const DISTANCE_LABELS: Readonly<Record<DistanceUnit, string>> = {
  km: "Distance (km)",
  mi: "Distance (mi)",
};

/**
 * The distance box's label, drawn with its unit's mark and said with the
 * unit's word, the drawn label's words first: "(mi)" is read as letters,
 * "m i" (#1634 A31). Both the box's `<label>` and the error summary's row
 * draw the one and say the other, so "(mi)" is never heard (#1639).
 */
function labelsFor(unit: DistanceUnit) {
  return {
    title: "Title",
    startedAt: "Started",
    durationS: "Minutes",
    distanceM: {
      shown: DISTANCE_LABELS[unit],
      said: `Distance in ${unitNames().distance[unit]}`,
    },
  };
}

function toSeconds(minutes: string): number {
  return Math.round(Number(minutes) * 60);
}

function toMetres(distance: string, unit: DistanceUnit): number {
  return Number(distance) * metresPer(unit);
}

/**
 * The server functions, handed in rather than imported: `../functions`
 * pulls TanStack Start's virtual server entry, so no test can import a file
 * that reaches it. Each prop's shape is the server function's own, so the
 * route passes them with no wrapper.
 */
export interface ManualRunFormProps {
  submitRun: (input: {
    data: z.infer<ReturnType<typeof manualRunInput>>;
  }) => Promise<{ id: string }>;
  /**
   * The day to start from, when the runner came from a Strava reminder
   * (Round 55 · 183): the day it arrived, "2026-11-12".
   */
  startedOn?: string | undefined;
  /**
  The runner's distance unit: Distance is typed in it.
  */
  distanceUnit: DistanceUnit;
}

/**
 * Started's first value: blank, or a carried day at its first minute. A
 * `datetime-local` holds a day only with a time, and 00:00 claims none:
 * the runner sets the hour (a guess for Design, design 212).
 */
export function startedFrom(day: string | undefined): string {
  return day === undefined ? "" : `${day}T00:00`;
}

export function ManualRunForm({
  submitRun,
  startedOn,
  distanceUnit,
}: Readonly<ManualRunFormProps>) {
  const leaveChanged = useLeaveChanged();
  const [title, setTitle] = useState("Morning run");
  const [startedAt, setStartedAt] = useState(startedFrom(startedOn));
  const [minutes, setMinutes] = useState("30");
  const [distance, setDistance] = useState("5");
  const [indoor, setIndoor] = useState(false);
  const [effort, setEffort] = useState<Effort | "">("");
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const labels = labelsFor(distanceUnit);

  const form = useFormSubmit({
    carry: "run",
    schema: manualRunInput(),
    action: async (values) => submitRun({ data: values }),
    // `useFormSubmit` fills the live region, waits a beat, then runs
    // `onSuccess`, which navigates away and unmounts it. A test that reads
    // the status inside that beat could kill this mutant.
    // Stryker disable next-line StringLiteral
    successMessage: "Run logged.",
    labels,
    onSuccess: async (created) => {
      // Equivalent mutant: rotating the key matters for a *second* run
      // typed into the same mounted form, and the navigation below means
      // there is never one. It stays because the navigation is the
      // caller's to change.
      // Stryker disable next-line CallExpression
      rotate();
      // Onto picking the outfit, as R1 ends — "Next · pick the outfit" —
      // not onto run detail (R-102): manual entry adds the run and hands
      // off to the same two steps as an import.
      await leaveChanged({
        to: "/feed/attach/$runId",
        params: { runId: created.id },
      });
    },
  });

  return (
    <FlowStep step={LOG_FLOW.intake}>
      <form
        method="post"
        ref={form.formRef}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.submit({
            title,
            startedAt: toEpochSeconds(startedAt),
            durationS: toSeconds(minutes),
            distanceM: toMetres(distance, distanceUnit),
            indoor,
            idempotencyKey,
            ...(effort !== "" && { effort }),
          });
        }}
      >
        <FormStatus>{form.status}</FormStatus>
        <FormErrorSummary
          rows={form.summaryRows}
          onFocusField={form.focusField}
          summaryRef={form.summaryRef}
        />
        <TextField
          name="title"
          label={labels.title}
          value={title}
          onChange={setTitle}
          field={form.field}
          error={form.fieldErrors.title}
          // R60·330: the title stays the runner's own. Other runners see
          // the run by its day and distance.
          hint="Only you see the title."
        />
        <FormField
          name="startedAt"
          label={labels.startedAt}
          error={form.fieldErrors.startedAt}
        >
          <input
            {...form.field("startedAt")}
            id="startedAt"
            type="datetime-local"
            value={startedAt}
            onChange={(event) => {
              setStartedAt(event.target.value);
            }}
            className="w-full border-none bg-transparent"
          />
        </FormField>
        <div className="flex gap-4">
          <div className="flex-1">
            <FormField
              name="durationS"
              label={labels.durationS}
              error={form.fieldErrors.durationS}
            >
              <input
                {...form.field("durationS")}
                id="durationS"
                type="number"
                min="1"
                value={minutes}
                onChange={(event) => {
                  setMinutes(event.target.value);
                }}
                className="w-full border-none bg-transparent"
              />
            </FormField>
          </div>
          <div className="flex-1">
            <FormField
              name="distanceM"
              label={<Spoken {...labels.distanceM} />}
              error={form.fieldErrors.distanceM}
            >
              <input
                {...form.field("distanceM")}
                id="distanceM"
                type="number"
                min="0.1"
                step="0.01"
                value={distance}
                onChange={(event) => {
                  setDistance(event.target.value);
                }}
                className="w-full border-none bg-transparent"
              />
            </FormField>
          </div>
        </div>
        {/* R54·166.3: saved with the form, so a checkbox, drawn from the
            shared set. */}
        <ToggleField
          name="indoor"
          // Drawn with its slash, said "or": "/" is read "slash" (#1634 A31).
          label={
            <Spoken shown="Indoor / treadmill" said="Indoor or treadmill" />
          }
          field={form.field}
          isOn={indoor}
          onChange={setIndoor}
        />
        <FormField
          name="effort"
          label="Effort (optional)"
          error={form.fieldErrors.effort}
        >
          <Select
            {...form.field("effort")}
            id="effort"
            value={effort}
            onChange={(event) => {
              // "" ("Not set") is not an effort, so it falls to the same "".
              const { value } = event.target;
              setEffort(isEffort(value) ? value : "");
            }}
          >
            <option value="">Not set</option>
            {EFFORTS.map((value) => (
              <option key={value} value={value}>
                {effortWords()[value]}
              </option>
            ))}
          </Select>
        </FormField>
        <FormFailureBand
          failure={form.failure}
          onRetry={form.retry}
          retryRef={form.retryRef}
        />
        <SubmitButton
          // The dot is drawn, the comma said (#1639 A9).
          label={
            <Spoken shown="Next · pick your kit" said="Next, pick your kit" />
          }
          pendingLabel="Logging"
          pending={form.pending}
        />
      </form>
    </FlowStep>
  );
}
