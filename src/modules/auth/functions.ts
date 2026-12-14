import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { env, primaryCoreDb, waitUntil } from "../../env";
import { changePasswordSchema } from "../../lib/contracts";
import {
  apiTokenCreateInput,
  apiTokenIdInput,
  tokenLinkInput,
} from "../../lib/contracts/api-tokens";
import { emailDepsFromEnv } from "../email";
import { settleOwedEmail } from "../ops/owed-email";
import { captureException } from "../ops/sentry";
import {
  apiTokensOf,
  createApiToken,
  revokeApiToken,
  sendTokenLink,
  tokenLinkState,
} from "./api-tokens";
import { sessionOrRedirect } from "./require-session";
import { requestSession } from "./session";
import { signedInOf } from "./signed-in";
import {
  changeCurrentPassword,
  checkCurrentPassword,
  requireSignedInSince,
  requireUserId,
  requireUserIdBeforeTerms,
  verifiedUserId,
} from "./require-user";
import { noInput } from "../../lib/no-input";

/**
 * Session for the current request; null when signed out. Read once per
 * request, with `signedInQuery` and every gate (`requestSession`).
 */
export const getSession = createServerFn({ method: "GET" }).handler(
  async () => {
    return requestSession(getRequestHeaders());
  },
);

/**
 * Who is signed in, for the shell's own decisions, read once at the root
 * (`signedInOf` says what it carries and why).
 */
export const signedInQuery = createServerFn({ method: "GET" }).handler(
  async () => signedInOf(await requestSession(getRequestHeaders())),
);

/**
 * ACC-7's Change password (R-124): the per-runner count on tries at the
 * current password, then Better Auth's change. Called from the server, so
 * the count sees every try.
 */
export const changeCredentialFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => changePasswordSchema().parse(data))
  .handler(async ({ data }) =>
    changeCurrentPassword(await requireUserId(), data),
  );

/**
 * Settings › API tokens' list (design 346): the runner's unrevoked
 * tokens. Before the terms, so a runner behind on them can still see and
 * revoke what reads their account.
 */
export const apiTokensQuery = createServerFn({ method: "GET" }).handler(
  async () => apiTokensOf(primaryCoreDb(), await requireUserIdBeforeTerms()),
);

/**
 * What API tokens says of the link in its search (owner, 2026-12-13):
 * live, run out, or none. Reads only, so opening the link spends nothing.
 * Before the terms, as the list is; Create still waits for them.
 */
export const tokenLinkQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => tokenLinkInput().parse(data))
  .handler(async ({ data }) =>
    tokenLinkState(
      primaryCoreDb(),
      await requireUserIdBeforeTerms(),
      data.link,
    ),
  );

/**
 * "Email me a link" (owner, 2026-12-13): for an account with no
 * password, a link to its confirmed address that stands in for the
 * password on one Create.
 */
export const sendTokenLinkFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => noInput.parse(data))
  .handler(async () =>
    sendTokenLink(primaryCoreDb(), await verifiedUserId(), emailDepsFromEnv()),
  );

/**
 * Create (design 346 §Tokens): a confirmed address, where the token's one
 * notice goes (D-113), and the proof: the password, or for an account
 * with none, the emailed link.
 */
export const createApiTokenFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => apiTokenCreateInput().parse(data))
  .handler(async ({ data }) => {
    const userId = await verifiedUserId();
    const { signedInAt } = await requireSignedInSince();
    return createApiToken(
      primaryCoreDb(),
      {
        ...data,
        expiresOn: data.expiresOn,
        currentPassword: data.currentPassword,
        link: data.link,
        userId,
        signedInAt,
        checkPassword: checkCurrentPassword,
      },
      {
        keepAlive: waitUntil,
        report: captureException,
        settle: settleOwedEmail,
        secret: env.API_TOKEN_SECRET,
      },
    );
  });

/**
 * Revoke: one of the runner's tokens stops at once. Before the terms, as
 * the list is.
 */
export const revokeApiTokenFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => apiTokenIdInput().parse(data))
  .handler(async ({ data }) =>
    revokeApiToken(
      primaryCoreDb(),
      await requireUserIdBeforeTerms(),
      data.tokenId,
    ),
  );

/**
 * Loader-side gate: the session, or a redirect to sign-in that comes back
 * to the guarded page — pass the loader's `location`.
 */
export async function requireSession(
  location: Readonly<{ pathname: string; searchStr: string }>,
): Promise<NonNullable<Awaited<ReturnType<typeof getSession>>>> {
  return sessionOrRedirect(await getSession(), location);
}
