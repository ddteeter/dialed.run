import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { z } from "zod";

import { session, user } from "../../src/db/schema-auth";
import { userProfiles } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { ACCOUNT_CLOSED_CODE } from "../../src/lib/contracts/access";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { createAuth } from "../../src/modules/auth/create-auth";
import { noPurge } from "../purge-spy";
import { recordingMail } from "../auth/mail-recorder";
import { OPEN_ACCESS } from "../auth/open-access";
import { banGate } from "../../src/modules/safety/runners";
import { banUser, unbanUser } from "../../src/modules/safety/runners/bans";
import { inBackground } from "../auth/background";

/**
 * SAF-4's sign-in block, through Better Auth itself on real D1: the gate
 * is a plugin, so what is under test is the plugin as the auth instance
 * loads it, not a function called on its own.
 */

const CLEAN_SCREEN = {
  verdict: () => Promise.resolve("clean" as const),
  report: () => {
    // this screen always answers
  },
};

function core() {
  return drizzle(env.DIALED_CORE);
}

// Built when a test runs, not while the file is collected (#1844).
function buildAuth() {
  return createAuth({
    db: core(),
    secret: "test-secret-not-for-production",
    background: inBackground,
    // The requests below come from http://localhost; without this Better
    // Auth trusts only the test bindings' https BETTER_AUTH_URL and refuses
    // them 403 "Invalid origin" (see test/auth/auth.test.ts).
    baseUrl: "http://localhost",
    passwordScreen: CLEAN_SCREEN,
    mail: recordingMail(),
    access: OPEN_ACCESS,
    plugins: [banGate()],
  });
}

const built: { auth?: ReturnType<typeof buildAuth> } = {};

function auth(): ReturnType<typeof buildAuth> {
  built.auth ??= buildAuth();
  return built.auth;
}

// Not a secret — fixture credentials for a throwaway in-memory D1.
const PASSWORD = ["closed", "account", "fixture"].join("-");

/**
A runner with an account and the profile row a ban is written to.
*/
async function runner(): Promise<{ userId: string; email: string }> {
  const email = `${newUlid().toLowerCase()}@example.test`;
  const signUp = await auth().api.signUpEmail({
    body: { name: "Runner", email, password: PASSWORD },
  });
  await core().insert(userProfiles).values({ userId: signUp.user.id });
  return { userId: signUp.user.id, email };
}

/**
Signing in over HTTP, as the form does — a response, never a throw.
*/
async function signIn(email: string): Promise<Response> {
  return auth().handler(
    new Request("http://localhost/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost",
      },
      body: JSON.stringify({ email, password: PASSWORD }),
    }),
  );
}

describe("a banned runner signing in (SAF-4)", () => {
  it("is refused with the closed code, the reason and the date, and no session is made", async () => {
    const { userId, email } = await runner();
    await banUser(
      {
        userId,
        reason: "Adverts for a supplement store.",
        rule: "spam",
        bannedBy: newUlid(),
      },
      noPurge,
    );

    const refused = await signIn(email);

    expect(refused.status).toBe(403);
    const body: unknown = await refused.json();
    expect(body).toMatchObject({ code: ACCOUNT_CLOSED_CODE });
    // The code alone: neither the operator's reason nor the ban's date
    // leaves the server (item 23's band prints neither).
    expect(JSON.stringify(body)).not.toContain("supplement");
    expect(body).not.toHaveProperty("closedAt");
    const sessions = await core()
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId));
    expect(sessions).toEqual([]);
  });

  it("refuses every way a session is made, not only the email form", async () => {
    // Google's callback and every other provider end in createSession, so
    // the hook on it is the one gate they all pass through.
    const { userId } = await runner();
    await banUser(
      {
        userId,
        reason: "spam",
        rule: "spam",
        bannedBy: newUlid(),
      },
      noPurge,
    );
    const context = await auth().$context;
    await expect(
      context.internalAdapter.createSession(userId),
    ).rejects.toMatchObject({ body: { code: ACCOUNT_CLOSED_CODE } });
  });

  it("signs in again once unbanned", async () => {
    const { userId, email } = await runner();
    await banUser(
      {
        userId,
        reason: "mistake",
        rule: "spam",
        bannedBy: newUlid(),
      },
      noPurge,
    );
    await unbanUser(userId, "desk-operator");

    const signedIn = await signIn(email);
    expect(signedIn.status).toBe(200);
  });

  it("lets a runner who was never banned straight in", async () => {
    const { email } = await runner();
    const signedIn = await signIn(email);
    expect(signedIn.status).toBe(200);
  });

  it("throws the code alone, never the reason or the date, which a Google redirect would put in its URL", async () => {
    const gate = banGate(() =>
      Promise.resolve({ banned: true, reason: "Spam accounts", bannedAt: 1 }),
    );
    const gated = createAuth({
      db: core(),
      secret: "test-secret-not-for-production",
      background: inBackground,
      baseUrl: "http://localhost",
      passwordScreen: CLEAN_SCREEN,
      mail: recordingMail(),
      access: OPEN_ACCESS,
      plugins: [gate],
    });
    const context = await gated.$context;
    await expect(
      context.internalAdapter.createSession(newUlid()),
    ).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { code: ACCOUNT_CLOSED_CODE },
    });
    // Exactly the code — no `message`, which Better Auth's redirect would
    // forward as `error_description`. `toHaveProperty` compares the whole
    // body.
    await expect(
      context.internalAdapter.createSession(newUlid()),
    ).rejects.toHaveProperty("body", { code: ACCOUNT_CLOSED_CODE });
  });

  it("deletes the session when a ban lands while it is being made", async () => {
    const { userId, email } = await runner();
    // Not banned when the gate first looks; banned by the time it looks
    // again, once the session row exists.
    const states = [
      { banned: false, reason: undefined, bannedAt: undefined },
      { banned: true, reason: "Spam.", bannedAt: 1 },
    ];
    const looked: string[] = [];
    const racing = createAuth({
      db: core(),
      secret: "test-secret-not-for-production",
      background: inBackground,
      baseUrl: "http://localhost",
      passwordScreen: CLEAN_SCREEN,
      mail: recordingMail(),
      access: OPEN_ACCESS,
      plugins: [
        banGate((id) => {
          looked.push(id);
          return Promise.resolve(
            states.shift() ?? { banned: true, reason: "", bannedAt: 1 },
          );
        }),
      ],
    });

    const refused = await racing.handler(
      new Request("http://localhost/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
        },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
    );

    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ code: ACCOUNT_CLOSED_CODE });
    expect(refused.headers.getSetCookie()).toEqual([]);
    expect(looked).toEqual([userId, userId]);
    const left = await core()
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId));
    expect(left).toEqual([]);
  });

  it("keeps the session when the second look still finds no ban", async () => {
    const { userId } = await runner();
    const context = await auth().$context;
    const made = await context.internalAdapter.createSession(userId);
    const kept = await core()
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId));
    expect(kept).toEqual([{ id: made.id }]);
  });

  it("is refused after a close that inserted the profile row", async () => {
    const email = `${newUlid().toLowerCase()}@example.test`;
    const signUp = await auth().api.signUpEmail({
      body: { name: "Runner", email, password: PASSWORD },
    });
    await banUser(
      {
        userId: signUp.user.id,
        reason: "Spam.",
        rule: "spam",
        bannedBy: newUlid(),
      },
      noPurge,
    );

    const refused = await signIn(email);

    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: ACCOUNT_CLOSED_CODE });
  });
});

/**
Base64url, as a JWT spells its parts — `=` only ever appears as padding.
*/
function base64url(value: object): string {
  return btoa(JSON.stringify(value))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
An id token Google would return — `getUserInfo` decodes, never verifies.
*/
function googleIdToken(email: string): string {
  const now = nowSeconds();
  const claims = {
    iss: "https://accounts.google.com",
    aud: "test-client",
    sub: newUlid(),
    email,
    email_verified: true,
    name: "Runner",
    iat: now,
    exp: now + 3600,
  };
  return `${base64url({ alg: "RS256", typ: "JWT" })}.${base64url(claims)}.sig`;
}

/**
 * Google's way in, through Better Auth's real callback handler: the
 * consent redirect is minted by `sign-in/social`, Google's token endpoint
 * is the only thing stubbed, and the callback runs as it would in
 * production. `handleOAuthUserInfo` ends in `createSession`, the gate
 * throws there, and the callback turns an `APIError` carrying a code into
 * a redirect to the error callback — not the 403 JSON the email form gets.
 */
describe("a banned runner signing in with Google (SAF-4)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const REASON = "Adverts for a supplement store.";

  function buildGoogle() {
    return createAuth({
      db: core(),
      secret: "test-secret-not-for-production",
      background: inBackground,
      baseUrl: "http://localhost",
      google: { clientId: "test-client", clientSecret: "test-client-secret" },
      passwordScreen: CLEAN_SCREEN,
      mail: recordingMail(),
      access: OPEN_ACCESS,
      plugins: [
        banGate(() =>
          Promise.resolve({ banned: true, reason: REASON, bannedAt: 1 }),
        ),
      ],
    });
  }

  let google: ReturnType<typeof buildGoogle>;
  beforeEach(() => {
    google = buildGoogle();
  });

  it("redirects to the error callback with the closed code alone, and sets no session", async () => {
    const email = `${newUlid().toLowerCase()}@example.test`;
    const started = await google.handler(
      new Request("http://localhost/api/auth/sign-in/social", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: "/",
          errorCallbackURL: "/auth/login",
          // Google makes an account only when sign-up asks it to (task
          // 126, ACC-5); this runner's first sign-in is that sign-up.
          requestSignUp: true,
        }),
      }),
    );
    expect(started.status).toBe(200);
    const consent = z.object({ url: z.string() }).parse(await started.json());
    const state = new URL(consent.url).searchParams.get("state") ?? "";
    const cookie = started.headers
      .getSetCookie()
      .map((line) => line.split(";", 1)[0])
      .join("; ");

    const tokenEndpoint = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        access_token: "google-access-token",
        id_token: googleIdToken(email),
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );

    const callback = await google.handler(
      new Request(
        `http://localhost/api/auth/callback/google?code=granted&state=${encodeURIComponent(state)}`,
        { headers: { cookie } },
      ),
    );

    expect(tokenEndpoint).toHaveBeenCalled();
    expect(callback.status).toBe(302);
    const landing = new URL(
      callback.headers.get("location") ?? "",
      "http://localhost",
    );
    expect(landing.pathname).toBe("/auth/login");
    expect(landing.searchParams.get("error")).toBe(ACCOUNT_CLOSED_CODE);
    // Never the reason: a URL lands in browser history and edge logs.
    expect(landing.href).not.toContain("supplement");
    expect(landing.searchParams.get("error_description") ?? "").not.toContain(
      REASON,
    );
    expect(
      callback.headers
        .getSetCookie()
        .some(
          (line) =>
            line.includes("session_token=") &&
            !line.includes("session_token=;"),
        ),
    ).toBe(false);
    const [created] = await core()
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    expect(created).toBeDefined();
    const sessions = await core()
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, created?.id ?? ""));
    expect(sessions).toEqual([]);
  });
});
