import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX } from "react";

import { newPasswordSchema } from "../../../lib/contracts";
import { FormStatus, INK_PILL, useFormSubmit } from "../../../ui";
import { SignedOutPanel, SignedOutReceipt } from "../../../ui/SignedOutPanel";
import { NewPasswordField } from "../../../ui/PasswordField";
import { ShellForm } from "./ShellForm";
import { ResetLinkExpired } from "../credentials";

function linkClass() {
  const classes = `target ${INK_PILL} no-underline`;
  return classes;
}

/**
 * Design 346's line on the done screen: a reset signs every session out
 * but revokes no read token, and the page, signed out, cannot list them
 * (the reset email does). A placeholder until Design's words (#1655;
 * owner, 2026-12-11), shown to every runner, since the page cannot tell
 * whether they made one. Its link opens API tokens through log-in.
 */
export const RESET_TOKENS_WORDS = {
  before: "Any read tokens you made still work. Revoke ones you don’t know in ",
  link: "Settings › Account › API tokens",
} as const;

/**
The run-out panel: a link with no token, or one the server refused.
*/
function RunOut(): JSX.Element {
  return (
    <SignedOutPanel heading="That link has run out">
      <div data-part="reset-expired" className="flex flex-col gap-6">
        <p className="m-0 text-lead">
          Reset links work once, for 1 hour. Ask for another.
        </p>
        <Link to="/account/forgot" className={linkClass()}>
          Send another
        </Link>
      </div>
    </SignedOutPanel>
  );
}

/**
 * ACC-4's second step: the link's page, where the new password is set
 * (undrawn: design deltas). The link is single use and lives an hour, and
 * spending it signs every session out, so the way on is Log in. A link
 * with no token has run out before anything is typed.
 */
export function ResetPassword({
  token,
  reset,
}: Readonly<{
  token: string | undefined;
  reset: (token: string, values: { password: string }) => Promise<void>;
}>): JSX.Element {
  return token === undefined ? (
    <RunOut />
  ) : (
    <ResetForm token={token} reset={reset} />
  );
}

function ResetForm({
  token,
  reset,
}: Readonly<{
  token: string;
  reset: (token: string, values: { password: string }) => Promise<void>;
}>): JSX.Element {
  const [password, setPassword] = useState("");
  // What a reset attempt came to: the password is set, or the link had run
  // out — which is not a failure the form can fix, so it replaces the form
  // rather than banding it.
  type Outcome = "set" | "expired";
  const [outcome, setOutcome] = useState<Outcome | undefined>();
  const form = useFormSubmit({
    schema: newPasswordSchema(),
    action: async (values): Promise<Outcome> => {
      try {
        await reset(token, values);
        return "set";
      } catch (error: unknown) {
        if (error instanceof ResetLinkExpired) return "expired";
        throw error;
      }
    },
    successMessage: "Password set.",
    onSuccess: (result) => {
      setOutcome(result);
    },
  });

  if (outcome === "set") {
    return (
      // A receipt, so the MONO kicker over the title, as every signed-out
      // receipt has (R55·181); its word is RESET (R57·258, #676).
      <SignedOutReceipt kicker="Reset" title="Password set">
        <div data-part="reset-done" className="flex flex-col gap-6">
          <FormStatus>{form.status}</FormStatus>
          <p className="m-0 text-lead">
            Log in with it. Every other device was signed out.
          </p>
          <p className="m-0 text-small text-quiet">
            {RESET_TOKENS_WORDS.before}
            <Link
              data-target="inline"
              to="/auth/login"
              search={{ redirect: "/account/tokens" }}
              className="font-semibold text-ink underline underline-offset-4"
            >
              {RESET_TOKENS_WORDS.link}
            </Link>
            .
          </p>
          <Link to="/auth/login" className={linkClass()}>
            Log in
          </Link>
        </div>
      </SignedOutReceipt>
    );
  }

  if (outcome === "expired") return <RunOut />;

  return (
    <SignedOutPanel heading="Set a new password">
      <ShellForm
        form={form}
        onSubmit={() => {
          void form.submit({ password });
        }}
        submitLabel="Set password"
        pendingLabel="Setting password"
      >
        <NewPasswordField
          value={password}
          onChange={setPassword}
          field={form.field}
          error={form.fieldErrors.password}
        />
      </ShellForm>
    </SignedOutPanel>
  );
}
