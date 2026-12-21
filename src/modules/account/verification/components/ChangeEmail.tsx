import { useState } from "react";
import type { JSX } from "react";

import {
  changeEmailSchema,
  CURRENT_PASSWORD_WRONG,
  currentPasswordLimited,
} from "../../../../lib/contracts";
import { EMAIL_SENDS_PER_HOUR } from "../../../../lib/contracts/email";
import { viewerClockLabel } from "../../../../lib/dates";
import type { ViewerZone } from "../../../../lib/dates";
import {
  FailureBand,
  FormElement,
  FormFailureBand,
  SubmitButton,
  TextField,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../../ui";
import { PasswordField } from "../../../../ui/PasswordField";
import type { ChangeResult } from "../verification";
import { limitedMessage } from "./ResendLink";

/**
 * Each field's label, which the summary names its row by.
 */
function labels() {
  return {
    email: "New email",
    currentPassword: "Current password",
  };
}

/**
 * The runner's own hourly count of change requests is used up, whatever
 * addresses they named (owner, 2026-11-15). The same window and number
 * as a link's limit, on the same clock.
 */
export function changesLimitedMessage(
  until: number,
  viewer: ViewerZone,
): string {
  return `That's ${String(EMAIL_SENDS_PER_HOUR)} address changes this hour. You can try again at ${viewerClockLabel(until, viewer)}.`;
}

/**
 * The server's refusal of the current password — wrong, or tried too
 * often — shaped the way `useFormSubmit` lands a field issue: the fix is
 * in that field.
 */
class PasswordRefused extends Error {
  readonly issues: readonly { path: string[]; message: string }[];
  constructor(message: string) {
    super(message);
    this.issues = [{ path: ["currentPassword"], message }];
  }
}

/**
 * ACC-8: Settings › Account › Email (undrawn: design deltas). The account
 * moves only when the new address's link is opened, so the page says where
 * the link went and that nothing has changed yet. Waits for a confirmed
 * address (round 26 #11; D-113): the button draws at full strength, and
 * the server's refusal opens the root's "Confirm your email first" with
 * the email change's own lead. Asks for the current password, as
 * Change password does: an open session alone must not be able to move
 * the account's address.
 */
export function ChangeEmail({
  current,
  request,
  viewer,
}: Readonly<{
  current: string;
  /**
   * The runner's home zone, for the limit's clock (R-96 (3)).
   */
  viewer: ViewerZone;
  request: (input: {
    data: { email: string; currentPassword: string; idempotencyKey: string };
  }) => Promise<ChangeResult>;
}>): JSX.Element {
  // Law 8b (#1408): a retry of this press resends its key; a new key once
  // a link has gone, or the address is edited.
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [outcome, setOutcome] = useState<ChangeResult | undefined>();
  const form = useFormSubmit({
    carry: "settings",
    schema: changeEmailSchema(),
    labels: labels(),
    action: async (values) => {
      const result = await request({ data: { ...values, idempotencyKey } });
      if (result.status === "wrong-password") {
        throw new PasswordRefused(CURRENT_PASSWORD_WRONG);
      }
      if (result.status === "password-limited") {
        const clock = viewerClockLabel(result.until, viewer);
        throw new PasswordRefused(currentPasswordLimited(clock));
      }
      return result;
    },
    successMessage: "Link sent.",
    onSuccess: (result) => {
      rotate();
      setOutcome(result);
    },
    // Refused for an unconfirmed address, the sheet leads with "Confirm
    // this address before you change it." (round 29 #11).
    confirmTrigger: "email-change",
    // Nothing was sent, so nothing is announced as sent: the hour's limit
    // draws its own band (#139's refusal path).
    refusal: {
      matches: (result) => result.status !== "sent",
      answer: setOutcome,
    },
  });

  // The Form Contract's frame, as Change password's (P1-01): the status
  // region, the summary on two or more field errors, one spacing.
  return (
    <FormElement
      form={form}
      dataPart="form"
      onSubmit={() => {
        void form.submit({ email, currentPassword });
      }}
    >
      <p className="m-0 text-body">
        Now <strong>{current}</strong>. We&apos;ll send a link to the new
        address, and the account moves when you open it.
      </p>
      <TextField
        name="email"
        label={labels().email}
        type="email"
        autoComplete="email"
        value={email}
        onChange={(value) => {
          setEmail(value);
          // An edited address is another press: the first may have landed
          // with its answer lost, and its key would answer this one as
          // sent, to the address it named (#1408).
          rotate();
        }}
        field={form.field}
        error={form.fieldErrors.email}
      />
      <PasswordField
        name="currentPassword"
        label={labels().currentPassword}
        autoComplete="current-password"
        value={currentPassword}
        onChange={setCurrentPassword}
        field={form.field}
        error={form.fieldErrors.currentPassword}
      />
      {outcome?.status === "sent" ? (
        <p data-state="sent" className="m-0 text-body">
          <span className="font-semibold">Sent ✓</span> Open the link we sent to
          the new address. Your email stays {current} until you do.
        </p>
      ) : undefined}
      {outcome?.status === "limited" || outcome?.status === "runner-limited" ? (
        <FailureBand
          kicker="Not sent"
          message={
            outcome.status === "limited"
              ? limitedMessage(outcome.until, viewer)
              : changesLimitedMessage(outcome.until, viewer)
          }
          onRetry={() => {
            void form.submit({ email, currentPassword });
          }}
        />
      ) : undefined}
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      <SubmitButton
        label="Send link"
        pendingLabel="Sending"
        pending={form.pending}
        tone="ink"
      />
    </FormElement>
  );
}
