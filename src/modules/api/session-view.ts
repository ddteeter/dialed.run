/**
 * `GET /v1/session` and sign-out (design 370 §A3), behind the session
 * gate: who the bearer is for, as the web's `getSession`,
 * `signedInQuery` and `optionalAccountQuery` say it, and the ending of
 * the bearer's session.
 */
import { eq } from "drizzle-orm";
import type { z } from "zod";

import { user } from "../../db/schema-auth";
import { coreDb } from "../../env";
import type {
  apiSessionViewSchema,
  apiSignedOutSchema,
} from "../../lib/contracts/api-v1/auth";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { firstRowWhere } from "../../lib/sql/keyed-read";
import { hasPasswordCredential } from "../account/data";
import { endApiSession } from "../auth/api-sessions";

/**
What a session row's `run` is handed, of which these read the session alone.
*/
interface InSession {
  readonly session: ApiSession;
}

/**
 * The runner `session` is for: their address, whether it is confirmed,
 * and whether the account signs in with a password. A session's account
 * is never gone (sessions go with the user row), so a missing row throws.
 */
export async function sessionView({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiSessionViewSchema>>> {
  const db = coreDb();
  const [row, hasPassword] = await Promise.all([
    firstRowWhere(db, user, eq(user.id, session.userId)),
    hasPasswordCredential(db, session.userId),
  ]);
  if (row === undefined) throw new Error("a session whose account is gone");
  return {
    user: {
      id: row.id,
      email: row.email,
      emailConfirmed: row.emailVerified,
      hasPassword,
    },
  };
}

/**
 * Ends `session`'s row, and so its bearer: the next request with it is
 * `AUTH_REQUIRED`. The runner's other sessions, web or app, stay.
 */
export async function signOut({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiSignedOutSchema>>> {
  await endApiSession(session.sessionId);
  return { signedOut: true };
}
