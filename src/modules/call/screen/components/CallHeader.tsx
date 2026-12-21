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
  dayWords,
  effortLineWords,
  pillWords,
  SCREEN_WORDS,
} from "../words";

/**
 * The hour sheet's other times (Design 428): every quarter hour from
 * 4:00 AM to 10:00 PM, "04:00" to "22:00".
 */
function otherTimes(): readonly string[] {
  return Array.from({ length: 73 }, (_, index) => {
    const minutes = 240 + index * 15;
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  });
}
function firstOther() {
  return "04:00";
}
function lastOther() {
  return "22:00";
}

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
The sheet's three rows (Design 428): the usual start, now, another time.
*/
const TIME_CHOICES = ["usual", "now", "other"] as const;
type TimeChoice = (typeof TIME_CHOICES)[number];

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
 * What the sheet holds until "Show this hour": the day, the row checked,
 * and the other time, kept while another row is checked so it comes
 * back when OTHER TIME does.
 */
interface SheetPick {
  day: CallDay;
  choice: TimeChoice;
  other: string;
}

/**
 * The hour sheet (366.4; Design 428): "When", TODAY / TOMORROW as a
 * segment, then the rows USUAL at the runner's usual start, NOW and OTHER
 * TIME, and "Show this hour", which asks for that hour and closes it.
 * Nothing is asked until then.
 */
function HourSheet({
  day,
  at,
  usual,
  isUtc,
  onAsk,
  onClose,
}: Readonly<CallHeaderProps & { onClose: () => void }>) {
  const [picked, pick] = useState<SheetPick>(() => ({
    day,
    choice: at === usual ? "usual" : "other",
    other: listedOther(at),
  }));
  return (
    <Sheet open onClose={onClose} label={SCREEN_WORDS.sheetTitle}>
      <div className="flex flex-col gap-6">
        <ChoiceList
          name="call-day"
          legend={SCREEN_WORDS.day}
          options={CALL_DAYS}
          optionLabels={dayWords()}
          optionStep="xs"
          layout="segmented"
          value={picked.day}
          field={choiceField}
          onChange={(option) => {
            pick(withDay(picked, option, usual, at));
          }}
        />
        <TimeRows
          picked={picked}
          usual={usual}
          isUtc={isUtc}
          at={at}
          pick={pick}
        />
        <button
          type="button"
          onClick={() => {
            onAsk({ day: picked.day, at: askedTime(picked, usual, at) });
            onClose();
          }}
          className={`target w-full ${INK_PILL}`}
        >
          {SCREEN_WORDS.showHour}
        </button>
      </div>
    </Sheet>
  );
}

/**
 * The sheet's rows, one radio group: USUAL with its time, NOW (drawn on
 * TOMORROW, unavailable, "Today only"), and OTHER TIME with its select of
 * quarter hours at the row's right. Choosing a time checks OTHER TIME.
 */
function TimeRows({
  picked,
  usual,
  isUtc,
  at,
  pick,
}: Readonly<{
  picked: SheetPick;
  usual: string | undefined;
  isUtc: boolean;
  at: string;
  pick: (next: SheetPick) => void;
}>) {
  const isTomorrow = picked.day === "tomorrow";
  return (
    <ChoiceList<TimeChoice>
      name="call-time-choice"
      legend={SCREEN_WORDS.time}
      options={
        usual === undefined
          ? TIME_CHOICES.filter((choice) => choice !== "usual")
          : TIME_CHOICES
      }
      optionLabels={{
        usual: SCREEN_WORDS.usual,
        now: SCREEN_WORDS.now,
        other: SCREEN_WORDS.otherTime,
      }}
      optionStep="sm"
      optionNotes={
        usual === undefined
          ? undefined
          : {
              usual: {
                shown: clockWords(usual, isUtc),
                said: clockWords(usual, isUtc),
              },
            }
      }
      optionHints={isTomorrow ? { now: SCREEN_WORDS.todayOnly } : undefined}
      optionUnavailable={isTomorrow ? ["now"] : undefined}
      optionAside={{
        other: (
          <Select
            aria-label={SCREEN_WORDS.otherTime}
            value={picked.choice === "other" ? picked.other : NO_CHOICE}
            onChange={(event) => {
              const time = otherTimes().find(
                (option) => option === event.target.value,
              );
              if (time !== undefined)
                pick({ ...picked, choice: "other", other: time });
            }}
          >
            <option value={NO_CHOICE}>{SCREEN_WORDS.pick}</option>
            {otherTimes().map((option) => (
              <option key={option} value={option}>
                {clockWords(option, isUtc)}
              </option>
            ))}
          </Select>
        ),
      }}
      value={picked.choice}
      field={choiceField}
      onChange={(option) => {
        pick(withChoice(picked, option, at));
      }}
    />
  );
}

/**
 * A day picked. NOW is today's only, so a day changed from it is
 * tomorrow: the usual start, or another time without one.
 */
function withDay(
  picked: SheetPick,
  day: CallDay,
  usual: string | undefined,
  at: string,
): SheetPick {
  const moved = { ...picked, day };
  if (picked.choice !== "now") return moved;
  return withChoice(moved, usual === undefined ? "other" : "usual", at);
}

/**
 * A row checked. OTHER TIME keeps the time it held, or takes the hour on
 * show, so "Show this hour" always has a time to ask.
 */
function withChoice(
  picked: SheetPick,
  choice: TimeChoice,
  at: string,
): SheetPick {
  return {
    ...picked,
    choice,
    other: picked.other === NO_CHOICE ? clampedOther(at) : picked.other,
  };
}

/**
The time asked: now, the usual start, or the other time.
*/
function askedTime(
  picked: SheetPick,
  usual: string | undefined,
  at: string,
): CallTime {
  if (picked.choice === "now") return "now";
  if (picked.choice === "usual") return usual ?? at;
  return picked.other === NO_CHOICE ? at : picked.other;
}

/**
The hour on show as an other time, or nothing when the list has no such time.
*/
function listedOther(at: string): string {
  return otherTimes().find((option) => option === at) ?? NO_CHOICE;
}

/**
 * The hour on show held to the list's ends: before 4:00 AM is 4:00 AM,
 * after 10:00 PM is 10:00 PM. Every hour shown is a quarter hour. The
 * middle of the three, sorted: "HH:MM" sorts as the clock does.
 */
function clampedOther(at: string): string {
  return (
    [firstOther(), at, lastOther()].toSorted((a, b) => a.localeCompare(b))[1] ??
    at
  );
}
