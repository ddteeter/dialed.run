/**
 * The session, for every reader in the app: the auth gates, the root's
 * `getSession` and `signedInQuery`, and raw route handlers.
 *
 * `requireUserId` reads headers from TanStack's server context, which only
 * exists inside a server function. A `server.handlers` route (the cached
 * photo GET, for one) has a real `Request` instead, so it needs a way in
 * that takes headers explicitly — without reaching for `auth.api` directly
 * and starting a fifth session idiom.
 */
import { auth } from "./instance";
import { sessionReader } from "./session-once";

/**
The request's session, read once however many ask (`./session-once`).
*/
export const requestSession = /*#__PURE__*/ sessionReader("cookie", (headers) =>
  auth.api.getSession({ headers }),
);

export function sessionFromRequest(request: Request) {
  return requestSession(request.headers);
}
