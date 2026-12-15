/**
 * The API's auth instance (design 370 §A3): the web's rules on the
 * app's transport. Built from `../instance-parts` as the web's is, with
 * three differences:
 *
 * - `bearer({ requireSignature: true })` and no TanStack cookie plugin,
 *   whose writes are lost outside a TanStack request. A bearer is the
 *   signed session token, never the raw one.
 * - Its own secret (`./secret`), so a bearer is no web cookie.
 * - The app's session life: thirty days, renewed daily, capped at a year
 *   (`../session-life`).
 *
 * No social provider. Built on first use, so a deployment without the
 * secret serves the web and every token row as before; each session row
 * is then a reported 500.
 */
import { bearer } from "better-auth/plugins/bearer";

import { env } from "../../../env";
import { API_ORIGIN } from "../../../lib/api-origin";
import { isLocalHttpOrigin } from "../../../lib/local-hosts";
import { createAuth } from "../create-auth";
import { sessionGates, sharedParts } from "../instance-parts";
import { API_SESSION } from "../session-life";
import { apiSessionSecret, type OtherSecrets } from "./secret";

/**
 * The origin the API's instance runs on: the API's host, or, when the
 * deployment is plain `http` on this machine (dev and e2e), its own
 * origin, under which `/v1/` is the API (`modules/api/dispatch.ts`).
 */
export function apiAuthOrigin(configured: string | undefined): string {
  return configured !== undefined && isLocalHttpOrigin(configured)
    ? configured
    : API_ORIGIN;
}

/**
What building the API's instance reads from the bindings.
*/
export interface ApiAuthBindings {
  readonly secret: string | undefined;
  readonly others: OtherSecrets;
  readonly configuredOrigin: string | undefined;
}

export function buildApiAuth(bindings: ApiAuthBindings) {
  return createAuth({
    ...sharedParts(),
    secret: apiSessionSecret(bindings.secret, bindings.others),
    baseUrl: apiAuthOrigin(bindings.configuredOrigin),
    plugins: [bearer({ requireSignature: true }), ...sessionGates()],
    session: API_SESSION,
  });
}

export type ApiAuth = ReturnType<typeof buildApiAuth>;

/**
The isolate's instance, once one has been built.
*/
const isolate: { auth?: ApiAuth } = {};

/**
 * What the isolate's bindings hand `buildApiAuth`: the API's secret, the
 * two keys it may not be, and the deployment's configured origin.
 */
export function apiAuthBindings(): ApiAuthBindings {
  return {
    secret: env.API_SESSION_SECRET,
    others: { web: env.BETTER_AUTH_SECRET, token: env.API_TOKEN_SECRET },
    configuredOrigin: env.BETTER_AUTH_URL,
  };
}

/**
 * The API's instance, built on the first request that asks. One that
 * cannot be built throws, every time, and nothing is kept.
 */
export function apiAuth(): ApiAuth {
  isolate.auth ??= buildApiAuth(apiAuthBindings());
  return isolate.auth;
}
