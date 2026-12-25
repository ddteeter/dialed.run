import { useRef, useState } from "react";
import type { RefObject } from "react";

import type { ConfirmTrigger } from "../lib/auth-signal";
import type { ControlFailure } from "./form";
import {
  classifyFailure,
  didAnswerRefusal,
  useRefusalAnswers,
} from "./use-form-submit";

/**
 * An action a control takes outside a form — Useful, Follow, Unblock,
 * Attach, Strava, a DS2 row — and what it says when that fails.
 *
 * Round 23, item 9 (design's product.md §4a), in one hook so every control
 * says it the same way:
 *
 * - **Not optimistic.** The control waits for the server behind its
 *   in-flight label (`pending` → `PendingLabel`, `inFlight`). A count
 *   changes, and a row leaves, on success only. Optimistic-then-rollback is
 *   the snap-back the ruling removes: *"the heart fills, the count ticks,
 *   then both reverse, and the runner has read a lie twice."*
 * - **The band names what is still true.** `kicker` is the caller's —
 *   `Not marked`, `Still blocked` — because only the caller knows the state
 *   it failed to change. The sentence is the Form Contract's cause line,
 *   from the same `classifyFailure` a submit uses, so "your connection
 *   dropped" cannot drift into a second phrasing.
 * - **It stays until the next attempt.** Running again, from the band's
 *   Try again or the control itself, clears it; success clears it; there
 *   is no timer, because a band that clears itself takes the retry with it.
 * - **One announcement.** `status` is the sentence for the screen's one
 *   status region (Accessibility Contract rule 08) — the caller renders it
 *   in its `FormStatus`, so a screen with two controls still has one
 *   region. Focus stays on the control.
 * - **Success is said when the screen would not show it** (#1120,
 *   #1125): a control that leaves on success (Mark all read) or whose
 *   in-flight word is also its result (Follow's "Following") passes
 *   `succeeded`, a sentence for the region and never drawn. It is set
 *   before `onSuccess` runs, so the caller's focus move comes after it:
 *   announce, then move (`FormStatus`). Most controls show their result
 *   and pass none.
 *
 * The re-entry guard is a ref, not state: two presses inside one render
 * would both read `pending` as false.
 */
export interface ControlAction<TArgs extends unknown[]> {
  pending: boolean;
  failure: ControlFailure | undefined;
  status: string;
  run: (...args: TArgs) => Promise<void>;
  /**
  Runs again with the arguments of the attempt that failed.
  */
  retry: () => void;
  retryRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The Form Contract's cause line, for a control. A form's server failure
 * reads "We had a problem on our end. Nothing changed."; a control's kicker already says
 * what did not change, so its sentence stops at the cause (§4a: *"Our end
 * failed." in place of the connection line*).
 *
 * Exported for a band that says what did not change in its own words and
 * needs only the cause under them — closet's `PHOTO NOT ADDED`, where
 * "Nothing changed" would contradict the garment that did save.
 */
export function causeLine(error: unknown): string {
  const failure = classifyFailure(error);
  return failure.kind === "server"
    ? "We had a problem on our end."
    : failure.message;
}

export function useControlAction<TArgs extends unknown[]>({
  action,
  kicker,
  onSuccess,
  succeeded = "",
  confirmTrigger,
  isSave = false,
}: {
  action: (...args: TArgs) => Promise<unknown>;
  /**
  The state still true if the action fails — "Not marked", "Still blocked".
  */
  kicker: string;
  onSuccess?: ((...args: TArgs) => void | Promise<void>) | undefined;
  /**
  The sentence the region says when the action works: "All marked read."
  */
  succeeded?: string | undefined;
  /**
   * Which control this is, should the server refuse it for want of a
   * confirmed address (design 133): the sentence "Confirm your email
   * first" leads with.
   */
  confirmTrigger?: ConfirmTrigger | undefined;
  /**
   * The control saves what the runner put together on the page — Attach's
   * picks — so a terms refusal loses it, as a form's does, and the prompt
   * says so (D-102). Most controls (Useful, Follow) lose nothing.
   */
  isSave?: boolean | undefined;
}): ControlAction<TArgs> {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<ControlFailure | undefined>();
  const [status, setStatus] = useState("");
  const inFlight = useRef(false);
  const lastArgs = useRef<TArgs | undefined>(undefined);
  const retryRef = useRef<HTMLButtonElement>(null);
  const answers = useRefusalAnswers();

  async function run(...args: TArgs): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    lastArgs.current = args;
    setPending(true);
    setFailure(undefined);
    setStatus("");
    try {
      await action(...args);
      setStatus(succeeded);
      await onSuccess?.(...args);
    } catch (error: unknown) {
      // Behind on the terms (D-96), or not confirmed yet (D-113): the
      // root's answer, not a band, and the control stays as it was,
      // because nothing changed.
      const { kind } = classifyFailure(error);
      if (didAnswerRefusal(kind, answers, confirmTrigger, isSave)) {
        return;
      }
      const message = causeLine(error);
      setFailure({ kicker, message, isRefused: kind === "refused" });
      setStatus(`${kicker}. ${message}`);
    } finally {
      setPending(false);
      inFlight.current = false;
    }
  }

  return {
    pending,
    failure,
    status,
    run,
    retry: () => {
      // A retry only exists once an attempt has failed, and that attempt
      // recorded its arguments before it ran.
      if (lastArgs.current !== undefined) void run(...lastArgs.current);
    },
    retryRef,
  };
}
