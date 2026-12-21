import { useState } from "react";
import type { JSX } from "react";

import { linksThisHourMessage } from "../../../../lib/contracts/email";
import { viewerClockLabel } from "../../../../lib/dates";
import type { ViewerZone } from "../../../../lib/dates";
import {
  ControlFailureBand,
  FailureBand,
  FormStatus,
  PendingLabel,
  SECONDARY_PILL,
  inFlight,
  useControlAction,
} from "../../../../ui";
import type { TokenLinkSent } from "../link";
import { createWords } from "./CreateTokenSheet";

/**
 * The owner's words (2026-12-13) for an account with no password, which
 * proves with an emailed link: the ask, its button, and what a press
 * that sent one (or found one live) says.
 */
export const LINK_WORDS = {
  button: "Email me a link",
  sent: "Check your email. The link works once, within the hour.",
} as const;

/**
The ask, naming the address the link goes to.
*/
export function linkAsk(address: string): string {
  return `Accounts that sign in with Google confirm by email. We’ll send a link to ${address}. It works once, within the hour.`;
}

/**
The kicker a refused or failed send wears: the link is the thing not sent.
*/
function notSent() {
  return "Not sent";
}

/**
 * The press: send, then keep what it answered. An account that has a
 * password since the page loaded reads the page again, which offers
 * Create with the password.
 */
function useSendLink(
  send: () => Promise<TokenLinkSent>,
  onHasPassword: () => Promise<void>,
) {
  const [answer, setAnswer] = useState<
    Exclude<TokenLinkSent, { status: "has-password" }> | undefined
  >();
  const control = useControlAction<[]>({
    action: async () => {
      setAnswer(undefined);
      const result = await send();
      if (result.status === "has-password") await onHasPassword();
      else setAnswer(result);
    },
    kicker: notSent(),
  });
  return { answer, control };
}

/**
 * API tokens for an account with no password (owner, 2026-12-11 and
 * 2026-12-13): in place of Create, the ask and "Email me a link". Once a
 * link is sent, or one is already live, the line that says to check the
 * email. Opened with a link that is spent, has run out or is not this
 * account's, that is said first. Past the hour's links to the address,
 * the band names when the next may go.
 */
export function TokenLinkAsk({
  address,
  isRunOut,
  viewer,
  send,
  onHasPassword,
}: Readonly<{
  address: string;
  /**
  The page was opened with a link that cannot make a token.
  */
  isRunOut: boolean;
  viewer: ViewerZone;
  send: () => Promise<TokenLinkSent>;
  onHasPassword: () => Promise<void>;
}>): JSX.Element {
  const { answer, control } = useSendLink(send, onHasPassword);
  const isSent = answer !== undefined && answer.status !== "limited";
  return (
    <div data-part="token-link" className="flex flex-col items-start gap-3">
      <FormStatus>{isSent ? LINK_WORDS.sent : control.status}</FormStatus>
      {isRunOut ? (
        <p className="m-0 text-small text-cold-text">
          {createWords().linkRunOut}
        </p>
      ) : undefined}
      {isSent ? (
        <p data-state="sent" className="m-0 text-small text-ink">
          {LINK_WORDS.sent}
        </p>
      ) : (
        <>
          <p className="m-0 text-small text-muted">{linkAsk(address)}</p>
          <button
            type="button"
            {...inFlight(control.pending)}
            onClick={() => {
              void control.run();
            }}
            className={`target self-start px-5 ${SECONDARY_PILL}`}
          >
            <PendingLabel
              label={LINK_WORDS.button}
              pendingLabel="Sending"
              pending={control.pending}
            />
          </button>
        </>
      )}
      {answer?.status === "limited" ? (
        <FailureBand
          kicker={notSent()}
          message={linksThisHourMessage(viewerClockLabel(answer.until, viewer))}
        />
      ) : undefined}
      <ControlFailureBand
        failure={control.failure}
        onRetry={control.retry}
        retryRef={control.retryRef}
      />
    </div>
  );
}
