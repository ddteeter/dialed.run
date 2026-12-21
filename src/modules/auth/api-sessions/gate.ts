/**
 * The `session` scheme's gate (design 370 §A2, §A3): the request gate a
 * row names, over the bearer alone, answered by value.
 *
 * - The API's instance is handed the `Authorization` header and nothing
 *   else of the request, so a cookie authenticates nothing here, whatever
 *   reached the frame.
 * - The session is read once per request by its bearer, and one made more
 *   than a year ago is refused and its row ended (`cappedSessions`).
 * - A gate's refusal is its code (`./refusals`). Any other throw, an
 *   instance that could not be built among them, goes on to the frame,
 *   which reports it as a 500.
 */
import { isAPIError } from "better-auth/api";
import { eq } from "drizzle-orm";

import { session as sessions } from "../../../db/schema-auth";
import { primaryCoreDb } from "../../../env";
import type {
  SessionAnswer,
  SessionGateName,
} from "../../../lib/contracts/api-v1/sessions";
import { gatesFor, type GateSide } from "../request-gates";
import { API_SESSION, capOf } from "../session-life";
import { sessionReader } from "../session-once";
import { apiAuth } from "./instance";
import { refusalOf } from "./refusals";

/**
What the cap reads of a session: its row and when it was made.
*/
interface Made {
  readonly session: { readonly id: string; readonly createdAt: Date };
}

/**
 * `read`'s answer. A session whose row was deleted between Better Auth's
 * read and its renewal (a sign-out everywhere, a ban, the cap) throws its
 * 401; it is read again, and finds none.
 *
 * Each read is awaited where it is made: an async function that returns a
 * promise already rejected adopts it a tick later, which workerd reports
 * as an unhandled rejection (as `../request-gates` says).
 */
async function settledRead<S>(
  read: (headers: Headers) => Promise<S | null>,
  headers: Headers,
): Promise<S | null> {
  try {
    return await read(headers);
  } catch (error) {
    if (!isAPIError(error) || error.status !== "UNAUTHORIZED") throw error;
    return await read(headers);
  }
}

/**
 * `read`'s session, held once per request by its bearer; or, for a
 * session made `cap` seconds ago or more, its row ended by `end` and then
 * `read` again, which finds none. Its `createdAt` is the sign-in's, which
 * no renewal moves.
 */
export function cappedSessions<S extends Made>(
  read: (headers: Headers) => Promise<S | null>,
  cap: number,
  end: (sessionId: string) => Promise<unknown>,
): (headers: Headers) => Promise<S | null> {
  return sessionReader("authorization", async (headers) => {
    const found = await settledRead(read, headers);
    if (
      found === null ||
      Date.now() < capOf(found.session.createdAt, cap).getTime()
    ) {
      return found;
    }
    await end(found.session.id);
    return await read(headers);
  });
}

/**
 * The gate a row names, on `side`, answering for the request's headers.
 * `side` is asked inside the gate, so an instance that cannot be built
 * fails the request it was built for.
 */
export function sessionGateOver(side: () => GateSide) {
  return async (
    headers: Headers,
    gate: SessionGateName,
  ): Promise<SessionAnswer> => {
    const bearer = headers.get("authorization");
    const presented = new Headers(
      bearer === null ? {} : { authorization: bearer },
    );
    try {
      const gates = gatesFor(() => presented, side());
      // Every name `SessionGateName` holds is a gate that answers an id:
      // a name that is not stops this compiling.
      const asked: () => Promise<string> = gates[gate];
      const userId = await asked();
      // The session the gate just read, held for this request: sign-out
      // ends it by this id.
      const sessionId = await gates.currentSessionId();
      if (sessionId === undefined) {
        throw new Error("a gate held a session that has no id");
      }
      return { held: true, session: { userId, sessionId } };
    } catch (error) {
      const refusal = refusalOf(error);
      if (refusal === undefined) throw error;
      return { held: false, refusal, hasCredentials: bearer !== null };
    }
  };
}

/**
 * Ends the app session whose row is `sessionId`: sign-out, and a session
 * past its cap. Its bearer then reads as no session at all.
 */
export async function endApiSession(sessionId: string): Promise<void> {
  await primaryCoreDb().delete(sessions).where(eq(sessions.id, sessionId));
}

/**
 * Ends the app session whose raw token is `token`: one sign-in made and
 * could not hand on (#2035), known by its token alone.
 */
export async function endApiSessionOf(token: string): Promise<void> {
  await primaryCoreDb().delete(sessions).where(eq(sessions.token, token));
}

/**
The API's sessions, each read once per request and held to the year's cap.
*/
export const apiSessions = /*#__PURE__*/ cappedSessions(
  (headers) => apiAuth().api.getSession({ headers }),
  API_SESSION.cap,
  endApiSession,
);

/**
The `session` scheme's gate in the Worker.
*/
export const apiSessionGate = /*#__PURE__*/ sessionGateOver(() => ({
  session: apiSessions,
  auth: apiAuth(),
}));
