/**
 * Runners for the app's sessions (design 370 §A3): accounts made through
 * an instance with open sign-up on the web's secret, as
 * `./request-gates.test.ts`' are, then signed in through the API's own
 * instance for a bearer, or the web's for a cookie.
 */
import { eq } from "drizzle-orm";

import { session } from "../../src/db/schema-auth";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { apiAuth } from "../../src/modules/auth/api-sessions";
import { createAuth } from "../../src/modules/auth/create-auth";
import { inBackground } from "./background";
import { recordingMail } from "./mail-recorder";
import { OPEN_ACCESS } from "./open-access";

const db = primaryCoreDb();

export const PASSWORD = ["api", "sessions", "fixture"].join("-");

/**
What the accounts' instance sent: a reset's link among it.
*/
export const accountMail = recordingMail();

/**
The accounts' instance, built afresh each time a test calls it, not while a
file is collected (#1844). Not kept between calls either: an instance built
before a mutant is on would never see it. `google` is a deployment that offers
its button.
*/
export function makeAccounts(
  google: Pick<Parameters<typeof createAuth>[0], "google"> = {},
) {
  return createAuth({
    db,
    secret: env.BETTER_AUTH_SECRET,
    background: inBackground,
    baseUrl: env.BETTER_AUTH_URL,
    passwordScreen: {
      verdict: () => Promise.resolve("clean" as const),
      report: () => {
        // this screen always answers
      },
    },
    mail: accountMail,
    access: OPEN_ACCESS,
    ...google,
  });
}

export interface Signed {
  readonly userId: string;
  readonly email: string;
  /**
  The value of `set-auth-token`: the signed session token.
  */
  readonly bearer: string;
}

export async function account(): Promise<{ userId: string; email: string }> {
  const email = `api-sessions-${newUlid().toLowerCase()}@example.test`;
  const { user: made } = await makeAccounts().api.signUpEmail({
    body: { name: "", email, password: PASSWORD },
  });
  return { userId: made.id, email };
}

/**
A bearer for `email`, signed in through the API's instance.
*/
export async function bearerFor(email: string): Promise<string> {
  const answered = await apiAuth().api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  const bearer = answered.headers.get("set-auth-token");
  if (bearer === null) throw new Error("no set-auth-token");
  return bearer;
}

/**
The web's session cookie for `email`, signed in on the web's instance.
*/
export async function cookieFor(email: string): Promise<string> {
  const answered = await makeAccounts().api.signInEmail({
    body: { email, password: PASSWORD },
    asResponse: true,
  });
  return (answered.headers.get("set-cookie") ?? "").split(";", 1)[0] ?? "";
}

/**
A runner signed in through the API's instance, holding its bearer.
*/
export async function signedIn(): Promise<Signed> {
  const { userId, email } = await account();
  return { userId, email, bearer: await bearerFor(email) };
}

/**
The web's cookie for a fresh runner, signed in on the web's instance.
*/
export async function webCookie(): Promise<{ userId: string; cookie: string }> {
  const { userId, email } = await account();
  return { userId, cookie: await cookieFor(email) };
}

export const asBearer = (token: string) =>
  new Headers({ authorization: `Bearer ${token}` });

/**
The row a bearer names: its token is the part before the signature.
*/
export async function rowOf(bearer: string) {
  const token = decodeURIComponent(bearer).split(".", 1)[0] ?? "";
  const [row] = await db.select().from(session).where(eq(session.token, token));
  return row;
}
