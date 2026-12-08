import { useState } from "react";
import type { JSX } from "react";

import {
  effortSchema,
  effortWords,
  type Effort,
  type TempUnit,
} from "../../../../lib/contracts";
import {
  FormField,
  INK_PILL,
  Mono,
  PRESSED_INK_HOVER_CLASS,
  Select,
  Sheet,
  Spoken,
} from "../../../../ui";
import {
  CALL_DAYS,
  type CallDay,
  type CallTabAsk,
  type CallTime,
} from "../ask";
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
 * A chosen thing is the ink fill and an unchosen one the hairline, as
 * A3's effort chips draw them; the tint is on press only (Round 20).
 */
const PICKED_CLASS = `bg-ink text-ground ${PRESSED_INK_HOVER_CLASS}`;
const UNPICKED_CLASS = "bg-transparent text-ink";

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
        <EffortSegment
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
 * The effort segment: four parts of one pill, the chosen one filled. A
 * group of toggles named "Effort", each saying whether it is pressed.
 */
function EffortSegment({
  effort,
  onPick,
}: Readonly<{ effort: Effort; onPick: (effort: Effort) => void }>) {
  return (
    <div
      role="group"
      aria-label={SCREEN_WORDS.effort}
      data-part="effort"
      className="grid grid-cols-4 overflow-hidden rounded-pill border border-ink"
    >
      {effortSchema.options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === effort}
          onClick={() => {
            onPick(option);
          }}
          className={`target-seam min-h-target cursor-pointer border-none ${option === effort ? PICKED_CLASS : UNPICKED_CLASS}`}
        >
          <Mono step="xs" className="font-semibold">
            {effortWords[option]}
          </Mono>
        </button>
      ))}
    </div>
  );
}

/**
 * A toggle in the sheet: TODAY, TOMORROW, NOW or USUAL.
 */
function Choice({
  isPicked,
  onPick,
  children,
}: Readonly<{ isPicked: boolean; onPick: () => void; children: string }>) {
  return (
    <button
      type="button"
      aria-pressed={isPicked}
      onClick={onPick}
      className={`target min-h-target cursor-pointer rounded-pill border border-ink px-4 ${isPicked ? PICKED_CLASS : UNPICKED_CLASS}`}
    >
      <Mono step="sm">{children}</Mono>
    </button>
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
  const other = picked.at === "now" || picked.at === usual ? "" : picked.at;
  return (
    <Sheet open onClose={onClose} label={SCREEN_WORDS.sheetTitle}>
      <div className="flex flex-col gap-6">
        <div role="group" aria-label={SCREEN_WORDS.day} className="flex gap-2">
          {CALL_DAYS.map((option) => (
            <Choice
              key={option}
              isPicked={picked.day === option}
              onPick={() => {
                pick({
                  day: option,
                  at:
                    option === "tomorrow" && picked.at === "now"
                      ? (usual ?? at)
                      : picked.at,
                });
              }}
            >
              {DAY_WORDS[option]}
            </Choice>
          ))}
        </div>
        <div className="flex flex-col gap-3">
          <div
            role="group"
            aria-label={SCREEN_WORDS.time}
            className="flex flex-wrap gap-2"
          >
            {isToday ? (
              <Choice
                isPicked={picked.at === "now"}
                onPick={() => {
                  pick({ day: "today", at: "now" });
                }}
              >
                {SCREEN_WORDS.now}
              </Choice>
            ) : undefined}
            {usual === undefined ? undefined : (
              <Choice
                isPicked={picked.at === usual}
                onPick={() => {
                  pick({ ...picked, at: usual });
                }}
              >
                {`${SCREEN_WORDS.usual} · ${clockWords(usual, isUtc)}`}
              </Choice>
            )}
          </div>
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
              <option value="">{SCREEN_WORDS.notSet}</option>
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
