import { Link } from "@tanstack/react-router";
import type { JSX } from "react";

import { dotted, MONO_CLASS, Spoken } from "../../../../ui";

/**
 * "STRAVA REMINDERS · ON ›", on a line under the runs list's title (Round
 * 55 · 235c), where it was a muted link alone under the list that read
 * as the empty state's second action. Not configured, there is nothing to
 * turn on, so no line — never a dead control.
 */
export function StravaRemindersLine({
  configured,
  connected,
}: Readonly<{ configured: boolean; connected: boolean }>):
  JSX.Element | undefined {
  if (!configured) return undefined;
  return (
    <Link
      to="/runs/strava"
      className={`target inline-flex items-center self-start ${MONO_CLASS.xs} text-ink underline underline-offset-4`}
    >
      {/* The dot is drawn, a comma said (#1639): whole, since each of a
          flex line's pieces is a word of its own to a screen reader. The
          › is drawn, not said. */}
      <Spoken {...dotted("Strava reminders", connected ? "On" : "Off")} />
      <span aria-hidden="true">&nbsp;&rsaquo;</span>
    </Link>
  );
}
