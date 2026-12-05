import { requestCache } from "../../lib/sql/d1-session";

/**
 * The session, read once per request (#565, design 334). Every auth gate
 * and every reader of the session asks for it; before this, a server-rendered
 * page read it three or four times, two statements each.
 *
 * Keyed by the request's `cookie` header, which is all a session is read
 * from here (no bearer plugin), so two callers holding the same headers
 * share one read. Held until the request writes to core
 * (`requestCache`): a session Better Auth refreshes in its first read is
 * read once more, and nothing a request changes is read stale after it.
 *
 * Apart from `./session`, which builds the instance, so a test can hand in
 * the read.
 */
export function sessionReader<S>(
  read: (headers: Headers) => Promise<S>,
): (headers: Headers) => Promise<S> {
  const held = requestCache<Promise<S>>();
  return (headers) =>
    held.heldOr(headers.get("cookie") ?? "", () => read(headers));
}
