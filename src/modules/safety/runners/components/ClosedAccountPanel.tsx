import { useState } from "react";
import type { JSX } from "react";

import { DELETION_LINK_TTL_S } from "../../../../lib/contracts/garments";
import { proseDayLabel } from "../../../../lib/dates";
import { whileFresh } from "../../../../lib/seen-revision";
import {
  Bracketed,
  CHALK_PILL,
  ControlFailureBand,
  FormStatus,
  Mono,
  QUIET_CANCEL,
  QUIET_PILL,
  inFlight,
  useControlAction,
} from "../../../../ui";
import { useFocusWhen } from "../../components/use-focus-when";
import type { DeskRunner } from "../runners";
import {
  closedLineOf,
  closedPanelOf,
  closedStatusOf,
  hasClosedActs,
  type ClosedPanel,
} from "./closed-panel";

/**
 * Reopen account (#1346) and Send deletion link (#1406): the account, and
 * the closure the page showed. A press the page is behind is refused as
 * "This changed since the page loaded.", and the page reads itself again.
 */
type OnClosed = (input: {
  data: { userId: string; bannedAt: number };
}) => Promise<unknown>;

/**
 * A press on the closed account, held to the closure the page showed: it
 * fails under `kicker`, and a refusal reads the page again (`whileFresh`),
 * since the page is behind.
 */
type ClosedPress = ReturnType<typeof useControlAction>;

/**
 * A press's failure band, under its own kicker.
 */
function PressBand({ press }: Readonly<{ press: ClosedPress }>): JSX.Element {
  return (
    <ControlFailureBand
      failure={press.failure}
      onRetry={press.retry}
      retryRef={press.retryRef}
    />
  );
}

function useClosedPress(
  act: OnClosed,
  kicker: string,
  press: Readonly<{ userId: string; bannedAt: number; onDone: () => void }>,
): ClosedPress {
  const { userId, bannedAt, onDone } = press;
  return useControlAction({
    action: () => whileFresh(() => act({ data: { userId, bannedAt } }), onDone),
    kicker,
    onSuccess: onDone,
  });
}

interface PanelProps {
  readonly runner: DeskRunner;
  /**
  When it was closed: Reopen and the link are held to this closure.
  */
  readonly bannedAt: number;
  /**
  The page's load time, in epoch seconds: what the link's state is read at.
  */
  readonly now: number;
  readonly reopen: OnClosed;
  readonly sendLink: OnClosed;
  readonly onDone: () => void;
}

/**
 * D8's closed account (round 64 #372–373): what is on record, where its
 * deletion stands, and the acts it has left. "Send deletion link" sits
 * beside Reopen, the same kind of pill, and neither is the panel's
 * primary: the Desk offers deletion, it doesn't do it. Once the runner
 * has chosen deletion there are none, since Reopen can't undo it, nor
 * once the purge has started (#1285).
 */
export function ClosedAccountPanel(props: PanelProps): JSX.Element {
  const panel = closedPanelOf(props.runner, props.now);
  const status = closedStatusOf(panel);
  return (
    <section className="flex flex-col gap-3 border border-hairline p-4">
      <h2 className="m-0">
        <Mono step="xs">Account closed</Mono>
      </h2>
      <p className="text-body">{closedLineOf(panel, props.runner.banReason)}</p>
      {status === undefined ? undefined : (
        <div data-part="deletion-status" className="flex flex-col gap-1">
          <Bracketed step="sm">{status.tag}</Bracketed>
          {status.line === undefined ? undefined : (
            <p className="m-0 text-small">{status.line}</p>
          )}
        </div>
      )}
      {hasClosedActs(panel) ? (
        <ClosedActs {...props} panel={panel} />
      ) : undefined}
    </section>
  );
}

/**
 * Reopen, and the deletion link's pill while one can be sent. Its ask
 * replaces the pills in place, and Cancel hands focus back to the pill.
 * The ask stays open only while the panel still offers a link: a page
 * read again after a refusal (another operator sent one) closes it, and
 * the pills carry the send's band, so the refusal is still said. Cancel
 * puts the send, and its band, away.
 */
function ClosedActs({
  runner,
  bannedAt,
  now,
  reopen,
  sendLink,
  onDone,
  panel,
}: PanelProps & { readonly panel: ClosedPanel }): JSX.Element {
  // The pills until the ask opens; "cancelled" is the pills again, focused.
  const [phase, setPhase] = useState<"asking" | "cancelled">();
  const closure = { userId: runner.userId, bannedAt, onDone };
  const reopening = useClosedPress(reopen, "Still closed", closure);
  const sending = useClosedPress(sendLink, "Not sent", closure);
  const focusPill = useFocusWhen(phase === "cancelled");
  const isOffersLink = panel.kind === "offer" || panel.kind === "expired";
  if (phase === "asking" && isOffersLink) {
    return (
      <LinkAsk
        ask={linkAskOf(runner, now)}
        sending={sending}
        onCancel={() => {
          setPhase("cancelled");
        }}
      />
    );
  }
  return (
    <>
      <FormStatus>{reopening.status}</FormStatus>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          {...inFlight(reopening.pending)}
          className={`target ${QUIET_PILL}`}
          onClick={() => {
            void reopening.run();
          }}
        >
          Reopen account
        </button>
        {isOffersLink ? (
          <button
            type="button"
            ref={focusPill}
            className={`target ${QUIET_PILL}`}
            onClick={() => {
              setPhase("asking");
            }}
          >
            {panel.kind === "expired" ? "Send again" : "Send deletion link"}
          </button>
        ) : undefined}
      </div>
      <PressBand press={reopening} />
      {phase === "asking" ? <PressBand press={sending} /> : undefined}
    </>
  );
}

/**
 * The ask's sentence (round 64 #372): to whom, until when, and that
 * nothing is deleted unless they use it. Desk days are UTC.
 */
function linkAskOf(runner: DeskRunner, now: number): string {
  const until = proseDayLabel(now + DELETION_LINK_TTL_S);
  return `Send a deletion link to ${runner.maskedEmail}? It works once, until ${until}. Nothing is deleted unless they use it.`;
}

/**
 * The ask, in place of the pills. A failed send fails here, as NOT SENT.
 */
function LinkAsk({
  ask,
  sending,
  onCancel,
}: Readonly<{
  ask: string;
  sending: ClosedPress;
  onCancel: () => void;
}>): JSX.Element {
  return (
    <div data-part="deletion-ask" className="flex flex-col gap-3">
      <p className="m-0 text-body">{ask}</p>
      <FormStatus>{sending.status}</FormStatus>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          {...inFlight(sending.pending)}
          className={`target ${CHALK_PILL}`}
          onClick={() => {
            void sending.run();
          }}
        >
          Send link
        </button>
        <button
          type="button"
          className={`target ${QUIET_CANCEL}`}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
      <PressBand press={sending} />
    </div>
  );
}
