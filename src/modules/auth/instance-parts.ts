/**
 * What both auth instances are built on (design 370 §A3): the web's
 * (`./instance`) and the API's (`./api-sessions`). One database, one set
 * of emails, one way in, one breach screen, and the gates that refuse a
 * session to a banned runner or one whose purge has started: so a rule a
 * runner is held to on the web holds on the app too, and the two cannot
 * drift.
 *
 * Wired to the bindings, so built on call, as each instance is.
 */
import type { BetterAuthPlugin } from "better-auth";

import { env, primaryCoreDb, waitUntil } from "../../env";
import { accessGate } from "../account/access";
import { authMail } from "../account/verification";
import { emailDepsFromEnv } from "../email";
import { verifyTurnstileToken } from "../ops/edge";
import { captureException } from "../ops/sentry";
import { banGate } from "../safety/runners";
import { stillWorkingTokensOnPrimary } from "./api-tokens";
import { breachVerdict } from "./breached-password";
import type { AuthConfig } from "./create-auth";
import { deletionGate } from "./leaving-gate";

/**
What each instance's config holds alike.
*/
export type SharedParts = Pick<
  AuthConfig,
  "db" | "passwordScreen" | "mail" | "background" | "access"
>;

export function sharedParts(): SharedParts {
  return {
    db: primaryCoreDb(),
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
      stillWorkingTokensOnPrimary,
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
  };
}

/**
 * The ban gate (task 128 · SAF-4): a banned runner's session is refused
 * wherever one is made — email, Google, any provider added later. The
 * deletion gate (task 126, ACC-9): once an account's purge has started,
 * no session is made for it, by any provider.
 */
export function sessionGates(): BetterAuthPlugin[] {
  return [banGate(), deletionGate(primaryCoreDb())];
}
