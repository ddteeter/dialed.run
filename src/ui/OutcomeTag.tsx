import type { JSX } from "react";

import { Mono } from "./Mono";

/**
 * What a press came to, drawn beside the control that was pressed
 * (Design 382, #1316): SAVED beside a switch once it saves, NOT SAVED
 * when it did not, COPIED beside Desk › Codes' Copy link (#1315).
 *
 * - **For the eye only.** The screen's one status region (Accessibility
 *   Contract rule 08) already says it, and stays, so the tag is hidden
 *   from screen readers rather than said twice.
 * - **Never timed out** (382): the caller clears it on the next press on
 *   the page, and leaving the page takes it with it.
 * - MONO.xs, no fill. Done is the board's teal, which as text is
 *   `--dialed-text` (T1: teal as a surface, the darker cut as words).
 *   Teal says it worked, so a failure is ink: a guess, Design 385
 *   (#1397).
 */
export function OutcomeTag({
  children,
  isFailed = false,
}: Readonly<{
  children: string;
  isFailed?: boolean | undefined;
}>): JSX.Element {
  return (
    <Mono
      step="xs"
      isUnheard
      className={isFailed ? "text-ink" : "text-dialed-text"}
    >
      {children}
    </Mono>
  );
}
