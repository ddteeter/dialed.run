/**
 * The auth gates for server functions.
 *
 * Every module's server functions call `requireUserId()`. A module-local
 * copy is an eslint error (`no-restricted-syntax`, see eslint.config.js),
 * and that rule exists because four hand-written copies across three lanes
 * had already drifted into three different error types — `Error`,
 * `UnauthenticatedError`, `AuthRequiredError` — which left the client with
 * no reliable way to tell "sign in again" from "something broke".
 *
 * This file imports `@tanstack/react-start/server`, so nothing in it can
 * be imported by a test or reached by mutation testing. It therefore holds
 * no decisions and no wiring: it hands TanStack's `getRequestHeaders`, and
 * the web's session reader and instance, to ./request-gates, where every
 * gate is built over the headers it reads when asked, and where each
 * gate's documentation is. Route loaders want
 * `requireSession` from ./functions, which redirects instead of throwing.
 */
import { getRequestHeaders } from "@tanstack/react-start/server";

import { auth } from "./instance";
import { gatesFor } from "./request-gates";
import { requestSession } from "./session";

export const {
  requireUserId,
  verifiedUserId,
  optionalVerifiedUserId,
  requireUserIdBeforeTerms,
  requireUserIdWhileLeaving,
  optionalUserId,
  currentSessionId,
  checkCurrentPassword,
  requireSignedInSince,
  changeCurrentPassword,
} = gatesFor(getRequestHeaders, { session: requestSession, auth });
