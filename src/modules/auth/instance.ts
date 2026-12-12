import { tanstackStartCookies } from "better-auth/tanstack-start";

import { env, primaryCoreDb, waitUntil } from "../../env";
import { accessGate } from "../account/access";
import { authMail } from "../account/verification";
import { emailDepsFromEnv } from "../email";
import { verifyTurnstileToken } from "../ops/edge";
import { captureException } from "../ops/sentry";
import { banGate } from "../safety/runners";
import { stillWorkingTokens } from "./api-tokens";
import { breachVerdict } from "./breached-password";
import { createAuth, googleCredentials } from "./create-auth";
import { deletionGate } from "./leaving-gate";

/**
The app auth instance. Server-side only — never import from client code.
*/
export const auth = createAuth({
  db: primaryCoreDb(),
  secret: env.BETTER_AUTH_SECRET,
  // The deployment's own origin (OPS-4): callbacks are built from it, and
  // its scheme decides secure cookies and rate limiting. `createAuth`
  // refuses to build on an origin that would leave both off by mistake.
  baseUrl: env.BETTER_AUTH_URL,
  google: googleCredentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
  // The ban gate (task 128 · SAF-4): a banned runner's session is refused
  // wherever one is made — email, Google, any provider added later.
  // The deletion gate (task 126, ACC-9): once an account's purge has
  // started, no session is made for it, by any provider.
  plugins: [tanstackStartCookies(), banGate(), deletionGate(primaryCoreDb())],
  passwordScreen: {
    verdict: (password) => breachVerdict(password),
    report: captureException,
  },
  // Task 126 (ACC-3, ACC-4): the confirm, existing-account and reset
  // emails, through modules/email.
  // A reset email lists the read tokens that still work (design 346).
  mail: authMail(
    primaryCoreDb(),
    emailDepsFromEnv,
    captureException,
    (userId) => stillWorkingTokens(primaryCoreDb(), userId),
  ),
  // Every email above leaves the request path, so no answer is slower for
  // an address that has an account (review of PR #119).
  background: waitUntil,
  // Task 126 (ACC-5): Turnstile and the invite code on sign-up, email and
  // Google, and the code spent as the account is made.
  // SA-L09: and an address an operator closed makes no account.
  access: accessGate(
    primaryCoreDb(),
    verifyTurnstileToken,
    undefined,
    env.CLOSED_ADDRESS_SECRET,
  ),
});
