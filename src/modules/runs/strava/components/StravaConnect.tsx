import type { JSX, ReactNode } from "react";
import { useState } from "react";

import {
  ControlFailureBand,
  FormStatus,
  inFlight,
  INK_PILL,
  Mono,
  PendingLabel,
  SECONDARY_PILL,
  StravaConsent,
  useControlAction,
} from "../../../../ui";
import { whileFresh } from "../../../../lib/seen-revision";
import type { ConnectionShown, StravaStatus } from "../oauth";

/**
 * The server functions, handed in rather than imported.
 *
 * `../functions` pulls TanStack Start's virtual server entry, and a file
 * that reaches it cannot be imported by any test — in either vitest
 * project, because the constraint is the import graph and not the runtime.
 * So the route wires them and this renders. Each prop's shape is the
 * server function's own, so the route passes them with no wrapper.
 */
export interface StravaConnectProps {
  configured: boolean;
  /**
  T1 or T3, and on T3 the connection Disconnect is held to (#1408).
  */
  status: StravaStatus;
  /**
  How many runs the runner has — what T3b promises is kept.
  */
  runCount: number;
  disconnect: (input: { data: ConnectionShown }) => Promise<unknown>;
  /**
  Reads the page again when a Disconnect was refused for a reconnect since.
  */
  onStale?: (() => void) | undefined;
}

/**
 * Disconnect, before it is confirmed: a text link that opens its confirm
 * (Round 55 · 238), not a second button competing with the status line.
 */
function disconnectLink() {
  return "target inline-flex items-center self-start border-none bg-transparent p-0 text-body font-semibold text-ink underline underline-offset-4";
}

/**
 * Connect and disconnect (Remaining Screens T1, T3; round 22, item 23;
 * round 25; round 26, item 21).
 *
 * **Not configured, nothing is drawn** — *"the row and button are absent
 * — never a dead control."* **Disconnect confirms**, as T3b draws it: what
 * is kept, what stops, and "Keep it" beside the verb. **A failure is a
 * control's** (round 23, item 9): the band under the control names what
 * is still true — `STILL CONNECTED` — and nothing snaps back, because
 * nothing moved before the server answered.
 *
 * There is no "reconnect" state any more (task 127). Nothing refreshes a
 * token, so nothing can find a grant broken; a runner who revokes us on
 * Strava's side is disconnected outright, and sees the connect button.
 */
export function StravaConnect({
  configured,
  status,
  runCount,
  disconnect,
  onStale,
}: Readonly<StravaConnectProps>): JSX.Element | undefined {
  const [isConfirming, setIsConfirming] = useState(false);
  const cut = useControlAction({
    kicker: "Still connected",
    action: (shown: ConnectionShown) =>
      whileFresh(() => disconnect({ data: shown }), onStale),
    onSuccess: () => {
      globalThis.location.reload();
    },
  });

  if (!configured) return undefined;

  if (!status.connected) {
    return (
      <div className="flex flex-col gap-3">
        {/* R39's T1: one line under the title, then the consent (Round
            55 · 238). */}
        <p className="m-0 text-body">So we can remind you to add your kit.</p>
        <StravaConsent />
        <p className="m-0 text-small text-muted">
          You&rsquo;ll approve this on Strava&rsquo;s own screen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <FormStatus>{cut.status}</FormStatus>
      {/* Round 55 · 238 (R39): one sentence. Its "Connected as {athlete}"
          drops the name, which nothing stores (owner, 2026-11-13). */}
      <p data-part="connected" className="m-0 text-body">
        Connected. We&rsquo;ll remind you when a run lands.
      </p>
      {isConfirming ? (
        <div
          data-slot="disconnect-confirm"
          className="flex flex-col gap-3 border border-ink p-4"
        >
          <h2 className="m-0 font-display text-lead">Disconnect Strava?</h2>
          <dl className="m-0 flex flex-col gap-2">
            {/* One run has no plural to count (R2-RUNS-07; owner,
                2026-11-14, on #704). */}
            <KeptOrStops word="Kept">
              {runCount === 1
                ? "Your run, its outfit and verdict"
                : `All ${String(runCount)} runs, their outfits and verdicts`}
            </KeptOrStops>
            {/* Round 25: nothing ever arrived on its own — connecting turns
                on a reminder, so disconnecting turns off the reminder, and
                adding runs by file is untouched. */}
            <KeptOrStops word="Kept">
              Adding runs: upload any run&rsquo;s file here, as always
            </KeptOrStops>
            <KeptOrStops word="Stops">The reminder after each run</KeptOrStops>
          </dl>
          {/* A confirm's pair (R54·167.1, D-186): the ink pill, then the
              hairline pill. Stacked at full width below 720; from 720 a
              row, primary first, 12 apart (167.2). They were
              field-radius rectangles (D1-16). */}
          <div className="flex flex-col gap-3 wide:flex-row wide:items-center">
            <button
              type="button"
              {...inFlight(cut.pending)}
              onClick={() => {
                void cut.run({ connectedAt: status.connectedAt });
              }}
              className={`target ${INK_PILL}`}
            >
              <PendingLabel
                label="Disconnect"
                pendingLabel="Disconnecting"
                pending={cut.pending}
              />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsConfirming(false);
              }}
              className={`target ${SECONDARY_PILL}`}
            >
              Keep it
            </button>
          </div>
          <ControlFailureBand
            failure={cut.failure}
            onRetry={cut.retry}
            retryRef={cut.retryRef}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setIsConfirming(true);
          }}
          className={disconnectLink()}
        >
          Disconnect
        </button>
      )}
    </div>
  );
}

/**
 * One line of T3b's table — "same grammar as read/never": a mono word, in
 * the dialed colour for what stays and the cold one for what stops, then
 * the sentence. *"No scare copy, no red."*
 */
function KeptOrStops({
  word,
  children,
}: Readonly<{ word: "Kept" | "Stops"; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex items-baseline gap-2">
      <dt>
        <Mono
          step="sm"
          className={word === "Kept" ? "text-dialed-text" : "text-cold-text"}
        >
          {word}
        </Mono>
      </dt>
      <dd className="m-0 text-body">{children}</dd>
    </div>
  );
}
