import { useState } from "react";
import type { JSX } from "react";

import {
  effortSchema,
  effortWords,
  type Effort,
  type TempUnit,
} from "../../../../lib/contracts";
import {
  ChoiceList,
  type FieldProps,
  FormField,
  INK_PILL,
  Mono,
  NO_CHOICE,
  Select,
  Sheet,
  Spoken,
} from "../../../../ui";
import {
  CALL_DAYS,
  type CallDay,
  type CallTabAsk,
  type CallTime,
} from "../../ask";
import {
  clockWords,
  DAY_WORDS,
  effortLineWords,
  pillWords,
  SCREEN_WORDS,
} from "../words";

/**
 * Every quarter hour of a day, "00:00" to "23:45": the hour sheet's
 * other times.
 */
const QUARTER_HOURS: readonly string[] = Array.from(
  { length: 96 },
  (_, index) =>
    `${String(Math.floor(index / 4)).padStart(2, "0")}:${String((index % 4) * 15).padStart(2, "0")}`,
);

/**
 * The header's choices are radio groups outside a form: a pick asks at
 * once, so nothing is in flight, invalid or described.
 */
function choiceField(name: string): FieldProps {
  return {
    name,
    readOnly: false,
    "aria-invalid": undefined,
    "aria-describedby": undefined,
    onInput: ignoreInput,
  };
}

function ignoreInput(): void {
  // A radio's change is handled by `onChange`; there is no text to keep.
}

/**
The sheet's two times by name: NOW, and the runner's usual start.
*/
type TimeChoice = "now" | "usual";

export interface CallHeaderProps {
  day: CallDay;
  at: string;
  /**
  The usual start the sheet offers, or none for a runner with no runs.
  */
  usual: string | undefined;
  isUtc: boolean;
  effort: Effort;
  unit: TempUnit;
  /**
  What a pick asks for; the route merges it into `/call`'s search.
  */
  onAsk: (ask: CallTabAsk) => void;
}

/**
 * C0's header (Round 69, 366.4): the day pill, which opens the hour
 * sheet; the effort segment EASY · STEADY · WORKOUT · RACE; and 366.2's
 * line in the runner's unit. No place picker, no A TRIP and no kit
 * actions until trips and kits are built.
 */
export function CallHeader(props: Readonly<CallHeaderProps>): JSX.Element {
  const [isOpen, setOpen] = useState(false);
  const pill = pillWords(props.day, props.at, props.isUtc);
  return (
    <div data-part="call-header" className="flex flex-col gap-4">
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
        className="target flex min-h-target cursor-pointer items-center gap-2 self-start rounded-pill border border-ink bg-transparent px-4 text-ink"
      >
        <Mono step="sm" className="font-semibold">
          <Spoken {...pill} />
        </Mono>
        <span aria-hidden="true">▾</span>
      </button>
      <div className="flex flex-col gap-2">
        {/* Keyed by the effort answered, so an answer replaces a pick
            still showing. Only the segment: the header stays, and a
            sheet opened before an answer lands stays open. */}
        <EffortSegment
          key={props.effort}
          effort={props.effort}
          onPick={(effort) => {
            props.onAsk({ effort });
          }}
        />
        <p className="m-0 text-small text-quiet">
          <Spoken {...effortLineWords(props.unit)} />
        </p>
      </div>
      {isOpen ? (
        <HourSheet
          {...props}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : undefined}
    </div>
  );
}

/**
 * The effort segment: one choice of four, EASY · STEADY · WORKOUT · RACE,
 * as a radio group in one joined track (A13: a choose-one set is a
 * radio group, not four pressed toggles). Its legend is heard, not
 * drawn: the board draws none.
 *
 * The pick shows at once, before the loader answers: a radio that does
 * not move when pressed tells a screen reader nothing happened. The
 * header keys the segment by the effort answered, so the answer
 * replaces this.
 */
function EffortSegment({
  effort,
  onPick,
}: Readonly<{ effort: Effort; onPick: (effort: Effort) => void }>) {
  const [picked, setPicked] = useState(effort);
  return (
    <div data-part="effort">
      <ChoiceList
        name="call-effort"
        legend={SCREEN_WORDS.effort}
        isLegendHeading
        options={effortSchema.options}
        optionLabels={effortWords}
        optionStep="xs"
        layout="segmented"
        value={picked}
        field={choiceField}
        onChange={(option) => {
          setPicked(option);
          onPick(option);
        }}
      />
    </div>
  );
}

/**
 * The hour sheet (366.4: B1 is not a screen; Design 428 places what it
 * holds): TODAY or TOMORROW, then NOW (today only), USUAL at the
 * runner's usual start, or another quarter hour, and "Make the call",
 * which asks for that hour and closes it. Nothing is asked until then.
 */
function HourSheet({
  day,
  at,
  usual,
  isUtc,
  onAsk,
  onClose,
}: Readonly<CallHeaderProps & { onClose: () => void }>) {
  const [picked, pick] = useState<{ day: CallDay; at: CallTime }>({
    day,
    at,
  });
  const isToday = picked.day === "today";
  const other = otherOf(picked.at, usual);
  return (
    <Sheet open onClose={onClose} label={SCREEN_WORDS.sheetTitle}>
      <div className="flex flex-col gap-6">
        <ChoiceList
          name="call-day"
          legend={SCREEN_WORDS.day}
          options={CALL_DAYS}
          optionLabels={DAY_WORDS}
          optionStep="sm"
          layout="chips"
          value={picked.day}
          field={choiceField}
          onChange={(option) => {
            pick({
              day: option,
              // Now is offered on today only, so a day changed from
              // now is tomorrow.
              at: picked.at === "now" ? (usual ?? at) : picked.at,
            });
          }}
        />
        <div className="flex flex-col gap-3">
          <ChoiceList<TimeChoice>
            name="call-time-choice"
            legend={SCREEN_WORDS.time}
            options={timeChoices(isToday, usual)}
            optionLabels={{
              now: SCREEN_WORDS.now,
              // Listed only with a usual start; `at` stands in for the type.
              usual: `${SCREEN_WORDS.usual} · ${clockWords(usual ?? at, isUtc)}`,
            }}
            optionStep="sm"
            layout="chips"
            value={timeChoiceOf(picked.at, usual)}
            field={choiceField}
            onChange={(option) => {
              pick(
                option === "now"
                  ? { day: "today", at: "now" }
                  : { ...picked, at: usual ?? picked.at },
              );
            }}
          />
          <FormField name="call-time" label={SCREEN_WORDS.otherTime}>
            <Select
              id="call-time"
              value={other}
              onChange={(event) => {
                const time = QUARTER_HOURS.find(
                  (option) => option === event.target.value,
                );
                if (time !== undefined) pick({ ...picked, at: time });
              }}
            >
              <option value={NO_CHOICE}>{SCREEN_WORDS.notSet}</option>
              {QUARTER_HOURS.map((option) => (
                <option key={option} value={option}>
                  {clockWords(option, isUtc)}
                </option>
              ))}
            </Select>
          </FormField>
        </div>
        <button
          type="button"
          onClick={() => {
            onAsk(picked);
            onClose();
          }}
          className={`target w-full ${INK_PILL}`}
        >
          {SCREEN_WORDS.makeCall}
        </button>
      </div>
    </Sheet>
  );
}

/**
NOW on today only, and USUAL for a runner with a usual start.
*/
function timeChoices(
  isToday: boolean,
  usual: string | undefined,
): readonly TimeChoice[] {
  return [
    ...(isToday ? (["now"] as const) : []),
    ...(usual === undefined ? [] : (["usual"] as const)),
  ];
}

/**
The "Other time" list's pick: a quarter hour that is not the usual start,
or nothing, for now and for the usual start the chips already show.
*/
function otherOf(at: CallTime, usual: string | undefined): string {
  return (
    QUARTER_HOURS.find((option) => option === at && option !== usual) ??
    NO_CHOICE
  );
}

/**
Which named time is picked, or neither for another quarter hour.
*/
function timeChoiceOf(
  at: CallTime,
  usual: string | undefined,
): TimeChoice | typeof NO_CHOICE {
  if (at === "now") return "now";
  return at === usual ? "usual" : NO_CHOICE;
}
