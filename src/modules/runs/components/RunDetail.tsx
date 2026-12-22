import { Link, useRouter } from "@tanstack/react-router";
import type { JSX } from "react";
import { useState } from "react";

import type { Units } from "../../../lib/contracts";
import { dayLabel } from "../../../lib/dates";
import { runClockLabel } from "../run-clock";
import { distanceForms, paceForms } from "../../../lib/contracts/measures";
import { ACTION_PRIMARY, dotted, Mono, Spoken } from "../../../ui";
import type { RunSummary } from "../service";
import { ConditionsRow } from "./ConditionsBlock";
import { SetConditionsSheet } from "./SetConditionsSheet";
import type { ConditionsActions } from "./SetConditionsSheet";

/**
 * Where a run came from, as the run strip names it — R1 calls hand entry
 * "BY HAND" — and as it is said: a bare "File" at the end of the line
 * does not say the run came from one (#1634 A56).
 */
const SOURCE_WORDS: Readonly<
  Record<RunSummary["source"], { shown: string; said: string }>
> = {
  file: { shown: "File", said: "from a file" },
  manual: { shown: "By hand", said: "entered by hand" },
  // Plan 160: fetched through Garmin's API, so Garmin is credited (G1).
  garmin: { shown: "Garmin", said: "from Garmin" },
  health: { shown: "Apple Health", said: "from Apple Health" },
};

/**
 * The strip's when line: its day, its time and where it came from, each
 * dot drawn and a comma said, as VerdictForm's header says its own
 * (#1639 A10), with the source said in words.
 */
function whenLine(run: RunSummary): { shown: string; said: string } {
  const day = dayLabel(run.startedAt, run.clockZone);
  const time = runClockLabel(run.startedAt, run.clockZone);
  const source = SOURCE_WORDS[run.source];
  return {
    shown: dotted(day, time, source.shown).shown,
    said: dotted(day, time, source.said).said,
  };
}

/**
 * Run detail's heading: drawn "Run", as the board draws it, and heard
 * "Run, Sat Aug 29", so moving by heading tells one run from another
 * (#1634 A21). The route hands it to `Page` as the title.
 */
export function RunTitle({
  run,
}: Readonly<{
  run: Pick<RunSummary, "startedAt" | "clockZone">;
}>): JSX.Element {
  // Both halves whole, so no reader joins "Run" and ", Sat" with a space.
  return (
    <Spoken
      shown="Run"
      said={`Run, ${dayLabel(run.startedAt, run.clockZone)}`}
    />
  );
}

export interface RunDetailProps {
  run: RunSummary;
  units: Units;
  actions: ConditionsActions;
}

/**
 * A run before its kit (round 22, "R Run before kit") — the only thing
 * such a run is waiting for is what the runner wore, so that is the
 * primary, in the log verb's pink, into A2 → A3. A run with an entry never
 * reaches here: the route sends it on to its verdict or its post.
 *
 * **No inputs on this screen.** The manual-temperature form is gone, for
 * one row: weather that arrived is A1's ink block, read-only; weather that
 * never came is "No conditions · Set ›", which opens R2b.
 */
export function RunDetail({
  run,
  units,
  actions,
}: Readonly<RunDetailProps>): JSX.Element {
  const router = useRouter();
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const pace = paceForms(run.durationS, run.distanceM, units.distance);

  return (
    <div className="flex flex-col gap-4">
      <div
        data-slot="run-strip"
        className="flex flex-col gap-2 border-b border-hairline pb-4"
      >
        <Mono step="xs" className="text-muted">
          <Spoken {...whenLine(run)} />
        </Mono>
        <p className="m-0 flex items-baseline gap-3">
          <span className="font-display text-display uppercase">
            {/* "6.2 miles" said, not "6.2 m i" (#1581). */}
            <Spoken {...distanceForms(run.distanceM, units.distance)} />
          </span>
          <Mono step="sm" className="text-label">
            {pace === undefined ? undefined : <Spoken {...pace} />}
          </Mono>
        </p>
      </div>

      <ConditionsRow
        run={run}
        units={units}
        onSet={() => {
          setIsSheetOpen(true);
        }}
      />

      <div data-slot="kit" data-state="empty" className="flex flex-col gap-1">
        {/* A heading, drawn as the label it was, as EntryDetail's Kit
            (#1127): moving by heading reaches it (#1634 A21). */}
        <h2 className="m-0 flex">
          <Mono step="xs" className="text-muted">
            Kit
          </Mono>
        </h2>
        <p className="m-0 text-body">
          No kit yet. Without one, this run can&rsquo;t teach your closet
          anything.
        </p>
      </div>

      <Link
        to="/feed/attach/$runId"
        params={{ runId: run.id }}
        data-slot="primary-action"
        className={`target ${ACTION_PRIMARY} no-underline`}
      >
        What did you wear?
      </Link>

      <SetConditionsSheet
        runId={run.id}
        hasPlace={run.hasPlace}
        units={units}
        open={isSheetOpen}
        onClose={() => {
          setIsSheetOpen(false);
        }}
        onDone={async () => {
          setIsSheetOpen(false);
          await router.invalidate();
        }}
        actions={actions}
      />
    </div>
  );
}
