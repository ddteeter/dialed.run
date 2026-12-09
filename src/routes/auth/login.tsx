import {
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";

import { signInSchema } from "../../lib/contracts";
import {
  AuthPage,
  CREDENTIAL_LABELS,
  CredentialFields,
  LoginCrossLink,
  SessionNotice,
  useAuthForm,
} from "../../modules/auth/components/auth-page";
import {
  AUTH_KICKER,
  googleReturn,
  onIfSignedIn,
  parseSignInSearch,
  signIn,
  useCarriedEmail,
} from "../../modules/auth/client";
import { signedInQuery } from "../../modules/auth/functions";
import { useGoogleSignIn } from "../../modules/auth/components/google-button";
import { AccountClosed } from "../../modules/safety/runners/components/AccountClosed";

/**
 * Au2 — and Au7 when a form was carried here by an expired session. The
 * search params are parsed by the module's schema; a bad one is dropped,
 * so an edited URL is still the ordinary log-in page. A runner already
 * signed in goes on (#1386).
 */
export const Route = createFileRoute("/auth/login")({
  validateSearch: parseSignInSearch,
  beforeLoad: (context) => onIfSignedIn(signedInQuery, context),
  component: LoginPage,
});

function LoginPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const [email, setEmail] = useCarriedEmail(search);
  const [password, setPassword] = useState("");
  const returns = googleReturn("/auth/login", search);

  const google = useGoogleSignIn({
    ...returns,
    returnedError: search.error,
    // fallow-ignore-next-line code-duplication -- two routes of the same kind are the same shape by mandate: createFileRoute + loader + useLoaderData + shell is exactly what server-functions-are-glue requires, and the branching that would make them differ is what it forbids
    leave: (url) => {
      globalThis.location.assign(url);
    },
  });
  const { form, cause } = useAuthForm({
    schema: signInSchema(),
    action: signIn,
    successMessage: "Signed in.",
    labels: CREDENTIAL_LABELS,
    onSuccess: async () => {
      // The shell reads "signed in" once, at the root; tell it.
      await router.invalidate();
      await navigate({ href: returns.callbackURL });
    },
  });

  return (
    // fallow-ignore-next-line code-duplication -- the AuthPage call both auth screens make; what differs is the fields, which is the entire content of the two screens
    <AuthPage
      heading="Log in"
      kicker={AUTH_KICKER}
      submitLabel="Log in"
      pendingLabel="Logging in"
      form={form}
      cause={cause}
      google={google}
      closed={<AccountClosed />}
      notice={<SessionNotice carried={search.carried} />}
      crossLink={
        <LoginCrossLink carried={search.carried} redirect={search.redirect} />
      }
      onSubmit={() => {
        void form.submit({ email, password });
      }}
    >
      <CredentialFields
        form={form}
        email={email}
        onEmail={setEmail}
        password={password}
        onPassword={setPassword}
        passwordAutoComplete="current-password"
        focusPasswordOnArrival={search.carried !== undefined}
        hasForgotLink
      />
    </AuthPage>
  );
}
