import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { PASSWORD_MIN_LENGTH, signUpSchema } from "../../lib/contracts";
import { TURNSTILE_ACTIONS } from "../../lib/turnstile-actions";
import {
  signUpPlaceQuery,
  turnstileSiteKeyQuery,
} from "../../modules/account/functions";
import {
  AuthCrossLink,
  AuthLegal,
  AuthPage,
  BirthDateField,
  CredentialFields,
  InviteCodeField,
  InviteOnlyLine,
  RequestAccessLink,
  SIGN_UP_LABELS,
  SignUpClosedHere,
  useAuthForm,
} from "../../modules/auth/components/auth-page";
import {
  googleReturn,
  NOT_CREATED,
  onIfSignedIn,
  parseSignInSearch,
  signUp,
} from "../../modules/auth/client";
import { signedInQuery } from "../../modules/auth/functions";
import { useGoogleSignIn } from "../../modules/auth/components/google-button";
import { AccountClosed } from "../../modules/safety/runners/components/AccountClosed";
import { Turnstile, useTurnstileToken } from "../../ui";

/**
 * Au2 · create an account (round 26 renumbered it): the invite code while
 * invite-only is on (round 26 #20), then email and password. The handle is
 * O0's, the first onboarding step (round 26 #7). Turnstile sits directly
 * above the primary and covers Google too (round 27 #12).
 */
export const Route = createFileRoute("/auth/signup")({
  // `error`: a failed Google round trip comes back to sign-up, and says so
  // (Au6). `code`: an invite link's, via `/join`.
  validateSearch: parseSignInSearch,
  // A runner already signed in has no account to make (#1386).
  beforeLoad: (context) => onIfSignedIn(signedInQuery, context),
  loader: async () => {
    const [{ siteKey }, { isFromBlockedRegion }] = await Promise.all([
      turnstileSiteKeyQuery(),
      signUpPlaceQuery(),
    ]);
    return { siteKey, isFromBlockedRegion };
  },
  component: SignupPage,
});

/**
 * Round 39 #69: a request placed in a closed state is told so on load,
 * in place of the form; everyone else gets the form.
 */
function SignupPage() {
  const search = Route.useSearch();
  const { isFromBlockedRegion } = Route.useLoaderData();
  const crossLink = (
    <AuthCrossLink
      prompt="Have an account?"
      to="/auth/login"
      label="Log in"
      redirect={search.redirect}
    />
  );
  return (
    <SignUpClosedHere
      heading="Create account"
      isClosed={isFromBlockedRegion}
      crossLink={crossLink}
    >
      <SignupForm crossLink={crossLink} />
    </SignUpClosedHere>
  );
}

function SignupForm({ crossLink }: Readonly<{ crossLink: ReactNode }>) {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const { siteKey } = Route.useLoaderData();
  const [inviteCode, setInviteCode] = useState(search.code ?? "");
  const [birthDate, setBirthDate] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // A Turnstile answer works once: every attempt takes it (ACC-5).
  const turnstile = useTurnstileToken();

  const google = useGoogleSignIn({
    ...googleReturn("/auth/signup", search),
    returnedError: search.error,
    leave: (url) => {
      globalThis.location.assign(url);
    },
    admission: () => ({
      inviteCode,
      birthDate,
      turnstileToken: turnstile.take(),
    }),
  });
  const { form, cause } = useAuthForm({
    schema: signUpSchema(),
    action: (values) => signUp(values, turnstile.take()),
    // The same words for a new address and a registered one: Au4 follows
    // either way, and so does this sentence (round 26 #11).
    successMessage: "Check your email.",
    labels: SIGN_UP_LABELS,
    onSuccess: async () => {
      await navigate({ to: "/account/check-email", search: { email } });
    },
  });

  return (
    <AuthPage
      heading="Create account"
      kicker={NOT_CREATED}
      submitLabel="Create account"
      pendingLabel="Creating account"
      form={form}
      cause={cause}
      google={google}
      closed={<AccountClosed />}
      legal={<AuthLegal />}
      turnstile={
        <Turnstile
          key={turnstile.widgetKey}
          siteKey={siteKey}
          action={TURNSTILE_ACTIONS.signUp}
          onToken={turnstile.onToken}
        />
      }
      intro={<InviteOnlyLine />}
      requestLink={<RequestAccessLink />}
      crossLink={crossLink}
      onSubmit={() => {
        void form.submit({ inviteCode, birthDate, email, password });
      }}
    >
      <InviteCodeField
        form={form}
        value={inviteCode}
        onChange={setInviteCode}
      />
      <BirthDateField form={form} value={birthDate} onChange={setBirthDate} />
      <CredentialFields
        form={form}
        email={email}
        onEmail={setEmail}
        password={password}
        onPassword={setPassword}
        passwordAutoComplete="new-password"
        passwordHint={`At least ${String(PASSWORD_MIN_LENGTH)} characters.`}
      />
    </AuthPage>
  );
}
