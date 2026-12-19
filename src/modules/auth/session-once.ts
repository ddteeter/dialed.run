import { requestCache } from "../../lib/sql/d1-session";

/**
 * The session, read once per request (#565, design 334). Every auth gate
 * and every reader of the session asks for it; before this, a server-rendered
 * page read it three or four times, two statements each.
 *
 * Keyed by the credential its side reads a session from (design 370
 * §A3): the `cookie` header on the app's side, whose instance has no
 * bearer plugin, and `authorization` on the API's, whose gate hands its
 * instance that header alone. So two callers holding the same credential
 * share one read. A request without it is not held: Better Auth answers
 * it with no session without reading D1, so there is nothing to save.
 * Held until the request writes to core
 * (`requestCache`): a session Better Auth refreshes in its first read is
 * read once more, and nothing a request changes is read stale after it.
 *
 * A session revoked elsewhere while this request runs ("Sign out
 * everywhere" on another device) still lets the rest of the request
 * through. That is the race every request already had: a revocation
 * landing just after a gate's own read is not seen either. A request is
 * one decision, taken once; the next request reads the session again.
 * Better Auth's `cookieCache`, which would stretch that to minutes, stays
 * off (#565).
 *
 * Apart from `./session`, which builds the instance, so a test can hand in
 * the read.
 */
export function sessionReader<S>(
  credential: "cookie" | "authorization",
  read: (headers: Headers) => Promise<S>,
): (headers: Headers) => Promise<S> {
  const held = requestCache<Promise<S>>();
  return (headers) => {
    const presented = headers.get(credential);
    return presented === null
      ? read(headers)
      : held.heldOr(presented, () => read(headers));
  };
}
