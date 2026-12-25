import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { account, user } from "../../src/db/schema-auth";
import { env, primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { newUlid } from "../../src/lib/ids";
import { apiDeps, serveApi } from "../../src/modules/api";
import { accountMail, makeAccounts } from "./app-sessions";

/**
 * "Forgot it?" on an account made with Google, which has no password. The
 * iPhone app logs in with an email and a password only (B-05), so the reset
 * link is how such a runner gets into it: it gives the account its first
 * password, and Google goes on working.
 */
const db = primaryCoreDb();
const SITE = env.BETTER_AUTH_URL ?? "";
const FIRST_PASSWORD = ["a", "first", "long", "passphrase"].join("-");

afterEach(() => {
  vi.restoreAllMocks();
});

function web() {
  return makeAccounts({
    google: { clientId: "test-client", clientSecret: "test-client-secret" },
  });
}

function post(path: string, body: unknown): Request {
  return new Request(`${SITE}/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: SITE },
    body: JSON.stringify(body),
  });
}

function part(value: unknown): string {
  return btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
Google's token endpoint, answering that the person at the consent page is
`email`.
*/
function googleSays(email: string): void {
  const claims = { sub: `google-${email}`, email, email_verified: true };
  const idToken = [part({ alg: "RS256" }), part(claims), "unread"].join(".");
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const { hostname } = new URL(
      input instanceof Request ? input.url : String(input),
    );
    expect(hostname).toBe("oauth2.googleapis.com");
    return Promise.resolve(
      Response.json({ access_token: "unused", id_token: idToken }),
    );
  });
}

/**
A press of the Google button, through to Google's return: where the browser
is sent, and whether it was given a session.
*/
async function throughGoogle(email: string, isSigningUp: boolean) {
  googleSays(email);
  const auth = web();
  const pressed = await auth.handler(
    post("sign-in/social", {
      provider: "google",
      callbackURL: "/",
      errorCallbackURL: "/auth/login",
      disableRedirect: true,
      requestSignUp: isSigningUp,
    }),
  );
  const { url } = z.object({ url: z.string() }).parse(await pressed.json());
  const back = new URL(`${SITE}/api/auth/callback/google`);
  back.searchParams.set("code", "from-google");
  back.searchParams.set("state", new URL(url).searchParams.get("state") ?? "");
  const cookie = pressed.headers
    .getSetCookie()
    .map((set) => set.split(";", 1)[0])
    .join("; ");
  const returned = await auth.handler(
    new Request(back, { headers: { cookie } }),
  );
  vi.restoreAllMocks();
  return {
    to: returned.headers.get("location"),
    isSignedIn: returned.headers
      .getSetCookie()
      .some((set) => /session_token=[^;]/.test(set)),
  };
}

async function loginsOf(email: string): Promise<string[]> {
  const rows = await db
    .select({ provider: account.providerId })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(eq(user.email, email));
  return rows
    .map((row) => row.provider)
    .toSorted((one, other) => one.localeCompare(other));
}

/**
The iPhone app's Log in.
*/
function appLogIn(email: string): Promise<Response> {
  return serveApi(
    new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": crypto.randomUUID(),
      },
      body: JSON.stringify({ email, password: FIRST_PASSWORD }),
    }),
    apiDeps(),
  );
}

describe("a reset on an account made with Google", () => {
  it("gives it a password the app takes, and Google still signs it in", async () => {
    const email = `google-only-${newUlid().toLowerCase()}@example.test`;
    expect(await throughGoogle(email, true)).toStrictEqual({
      to: "/",
      isSignedIn: true,
    });
    expect(await loginsOf(email)).toStrictEqual(["google"]);
    const before = await appLogIn(email);
    expect(before.status).toBe(401);

    await web().api.requestPasswordReset({ body: { email } });
    const sent = accountMail.calls.filter((call) => call.email === email);
    expect(sent.map((call) => call.kind)).toStrictEqual(["resetPassword"]);
    const reset = await web().handler(
      post("reset-password", {
        token: sent[0]?.token,
        newPassword: FIRST_PASSWORD,
      }),
    );
    expect(reset.status).toBe(200);
    expect(await loginsOf(email)).toStrictEqual(["credential", "google"]);

    const after = await appLogIn(email);
    expect(after.status).toBe(200);
    expect(after.headers.get("set-auth-token")).not.toBeNull();
    expect(await throughGoogle(email, false)).toStrictEqual({
      to: "/",
      isSignedIn: true,
    });
    expect(await loginsOf(email)).toStrictEqual(["credential", "google"]);
  });
});
