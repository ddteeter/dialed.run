import { useState } from "react";
import type { JSX, ReactNode } from "react";

import {
  changePasswordSchema,
  CURRENT_PASSWORD_WRONG,
  currentPasswordLimited,
} from "../../../lib/contracts";
import { viewerClockLabel } from "../../../lib/dates";
import type { ViewerZone } from "../../../lib/dates";
import { useFormSubmit } from "../../../ui";
import { AUTH_COPY } from "../auth-copy";
import type { PasswordChange } from "../change-password";
import { AuthFieldError } from "../credentials";
import { NewPasswordField, PasswordField } from "../../../ui/PasswordField";
import { ShellForm } from "./ShellForm";

/**
A re-read that failed: the list shows as the page loaded it.
*/
function theListAsItWas(): void {
  // Nothing to do: the change is made, and the list stands.
}

function labels() {
  return {
    currentPassword: "Current password",
    password: "New password",
  };
}

/**
 * The server's refusal, as the field it lands on: the current password
 * wrong or tried too often (round 28 #10, in the runner's own time), or the
 * new one breached. A change answers nothing.
 */
function refusalOf(
  result: PasswordChange,
  viewer: ViewerZone,
): AuthFieldError | undefined {
  if (result.status === "wrong") {
    return new AuthFieldError("currentPassword", CURRENT_PASSWORD_WRONG);
  }
  if (result.status === "limited") {
    const clock = viewerClockLabel(result.until, viewer);
    return new AuthFieldError("currentPassword", currentPasswordLimited(clock));
  }
  return result.status === "breached"
    ? new AuthFieldError("password", AUTH_COPY.passwordBreached)
    : undefined;
}

/**
 * ACC-7: Settings › Account › Password (undrawn: design deltas). The
 * current password, then the new one on sign-up's floor; every other
 * session is signed out when it changes, and the page stays, saying so.
 * The change is the server's (`changeCredentialFn`, R-124), so the
 * per-runner limit on tries at the current password applies here as it
 * does on Change email. Once changed, `afterChange` follows: the tokens
 * that still work, since a change revokes none (design 346), shown once
 * `reread` has read the page again, so the list is the server's as of the
 * change, not as the page first loaded. A re-read that fails shows the
 * list as it was: the change is made either way.
 */
export function ChangePassword({
  change,
  viewer,
  afterChange,
  reread,
}: Readonly<{
  change: (input: {
    data: { currentPassword: string; password: string };
  }) => Promise<PasswordChange>;
  /**
   * The runner's home zone, for the limit's clock (R-96 (3)).
   */
  viewer: ViewerZone;
  /**
  What the page shows once the password is changed (route-wired).
  */
  afterChange: ReactNode;
  /**
  Reads the page's data again, `afterChange`'s list with it (route-wired).
  */
  reread: () => Promise<unknown>;
}>): JSX.Element {
  const [isChanged, setIsChanged] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const form = useFormSubmit({
    carry: "settings",
    schema: changePasswordSchema(),
    action: async (values) => {
      const refusal = refusalOf(await change({ data: values }), viewer);
      if (refusal !== undefined) throw refusal;
    },
    successMessage: "Password changed. Every other device was signed out.",
    labels: labels(),
    onSuccess: () => {
      setCurrentPassword("");
      setPassword("");
      void reread()
        .catch(theListAsItWas)
        .then(() => {
          setIsChanged(true);
        });
    },
  });

  return (
    <>
      <ShellForm
        form={form}
        onSubmit={() => {
          void form.submit({ currentPassword, password });
        }}
        submitLabel="Change password"
        pendingLabel="Changing password"
      >
        <PasswordField
          name="currentPassword"
          label={labels().currentPassword}
          autoComplete="current-password"
          value={currentPassword}
          onChange={setCurrentPassword}
          field={form.field}
          error={form.fieldErrors.currentPassword}
        />
        <NewPasswordField
          value={password}
          onChange={setPassword}
          field={form.field}
          error={form.fieldErrors.password}
        />
      </ShellForm>
      {isChanged ? afterChange : undefined}
    </>
  );
}
