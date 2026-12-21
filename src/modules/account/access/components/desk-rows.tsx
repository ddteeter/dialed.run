import { useEffect, useState } from "react";
import type { JSX } from "react";

import { monthDayLabel } from "../../../../lib/dates";
import { whileFresh } from "../../../../lib/seen-revision";
import { FailureBand, useControlAction } from "../../../../ui";

const MINUTE_S = 60;
function hourS() {
  return 60 * MINUTE_S;
}
function dayS() {
  return 24 * hourS();
}
/**
From here an age is a date (round 28 #9: "From 30 days on they show a date").
*/
function datedFromS() {
  return 30 * dayS();
}

/**
 * An age as round 28 #9 draws it, in MONO.sm capitals: `NOW` under a
 * minute, then whole minutes, hours and days (`12M`, `5H`, `3D`), and a
 * date (`AUG 29`) from 30 days. Lowercase here; the mono step's CSS sets
 * the capitals, so a screen reader hears "5h", not five letters.
 */
export function ageLabel(createdAt: number, asOf: number): string {
  const seconds = Math.max(0, asOf - createdAt);
  if (seconds < MINUTE_S) return "now";
  if (seconds < hourS()) return `${String(Math.floor(seconds / MINUTE_S))}m`;
  if (seconds < dayS()) return `${String(Math.floor(seconds / hourS()))}h`;
  if (seconds < datedFromS()) return `${String(Math.floor(seconds / dayS()))}d`;
  return monthDayLabel(createdAt);
}

/**
 * A row action's server function: the row by id, and whatever else the
 * press must carry (Undo, the revoke it undoes, #1347).
 */
export type RowAction<Data extends RowData = RowData> = (input: {
  data: Data;
}) => Promise<unknown>;

interface RowData {
  readonly id: string;
}

/**
 * What each row action says when it fails, under its own row (round 29
 * #14): the state still true, and the board's sentence. The page-level
 * band is gone; only New code, which has no row yet, keeps the form's.
 */
const ROW_FAILURES = {
  invite: {
    kicker: "Not sent",
    sentence: "Send invite didn't go through. No email went out. Try again?",
  },
  decline: {
    kicker: "Still waiting",
    sentence:
      "Decline didn't go through. The request is still here. Try again?",
  },
  undo: {
    kicker: "Still revoked",
    sentence: "Undo didn't go through. Try again?",
  },
  revoke: {
    kicker: "Still active",
    sentence: "Revoke didn't go through. Try again?",
  },
} as const;

type RowFailureKind = keyof typeof ROW_FAILURES;

/**
 * One row action: in flight behind the server (never optimistic), which
 * row it was last pressed on, and that row's band. A failure is said once
 * in the page's one status region, in the band's own words; focus stays on
 * the control, and Try again repeats the same action on the same row. A
 * press the server refused because the row moved on since the page loaded
 * (design 324) says the server's sentence in place of the board's, and
 * the page is read again, so the next press holds what it shows now.
 */
export function useRowAction<Data extends RowData = RowData>({
  kind,
  act,
  onChanged,
  announce,
  onSuccess,
}: Readonly<{
  kind: RowFailureKind;
  act: RowAction<Data>;
  onChanged: () => Promise<void>;
  announce: (sentence: string) => void;
  onSuccess?: (() => void) | undefined;
}>) {
  const { kicker, sentence } = ROW_FAILURES[kind];
  const [target, setTarget] = useState<string>();
  const control = useControlAction<[Data]>({
    kicker,
    action: async (data) => {
      await whileFresh(
        () => act({ data }),
        () => void onChanged(),
      );
      await onChanged();
    },
    onSuccess,
  });
  const { failure } = control;
  const said = failure?.isRefused === true ? failure.message : sentence;
  useEffect(() => {
    if (failure !== undefined) announce(`${kicker}. ${said}`);
  }, [failure, announce, kicker, said]);
  return {
    isFailed: failure !== undefined,
    run: (data: Data) => {
      setTarget(data.id);
      void control.run(data);
    },
    /**
    The band under `id`'s row, when this action failed there.
    */
    bandFor: (id: string): JSX.Element | undefined =>
      failure !== undefined && id === target ? (
        <FailureBand
          kicker={failure.kicker}
          message={said}
          // A refusal has no Try again: it would send what the server has
          // just refused, and the reloaded row's own control is the press.
          onRetry={failure.isRefused === true ? undefined : control.retry}
          retryRef={control.retryRef}
        />
      ) : undefined,
  };
}

/**
One row action, as a row uses it: press it on a row, and read that row's band.
*/
export type RowActionHandle<Data extends RowData = RowData> = Readonly<{
  run: (data: Data) => void;
  bandFor: (id: string) => JSX.Element | undefined;
}>;
