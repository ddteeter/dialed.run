import type { JSX } from "react";

import { Mono, Spoken } from "../../../ui";
import { removalDueSaid } from "../rules/contracts";

/**
 * The TAKE IT DOWN Act's 48 hours at a Desk row's head (R55·197): "DUE IN
 * 31H" as bold hi-viz text while they run, and once they have run out
 * OVERDUE as a filled hi-viz tag with ink text. A Review row an
 * intimate-image report started wears it, and so does every removal
 * request. Uppercase in CSS, so what is said stays in normal case.
 *
 * Drawn as `due` says it, and said "due in 31 hours" (#1124, owner
 * 2026-12-03): "31H" was read as a letter. Both are counted from `asOf`.
 */
export function DueClock({
  due,
  dueAt,
  asOf,
}: Readonly<{ due: string; dueAt: number; asOf: number }>): JSX.Element {
  const said = <Spoken shown={due} said={removalDueSaid(dueAt, asOf)} />;
  // Due this very second counts as out.
  return dueAt <= asOf ? (
    <Mono
      step="xs"
      className="bg-hi-viz px-2 py-1 font-semibold text-accent-ink"
    >
      {said}
    </Mono>
  ) : (
    <Mono step="xs" className="font-semibold text-hiviz-text">
      {said}
    </Mono>
  );
}
