import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { session, user } from "../../src/db/schema-auth";
import { accountDeletions, termsAcceptances } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { createAuth } from "../../src/modules/auth/create-auth";
import { auth } from "../../src/modules/auth/instance";
import { gatesFor } from "../../src/modules/auth/request-gates";
import { requestSession } from "../../src/modules/auth/session";
import { inBackground } from "./background";
import { recordingMail } from "./mail-recorder";
import { OPEN_ACCESS } from "./open-access";
import { refused } from "./stray-rejection";

/**
 * Every session gate reached from a `Headers` value (API-03, design 346):
 * each one asks its own decision, over the session those headers carry,
 * against no session, a session nobody holds, an unconfirmed address, a
 * confirmed one, a runner behind on the terms and one whose account is set
 * to be deleted. The decisions themselves are ./terms-gate.test.ts's and
 * ./leaving-gate.test.ts's subject; this is the wiring `require-user.ts`
 * hands its headers to, which no test could reach before.
 *
 * The sessions are real: signed in through an instance with open sign-up
 * on the app's own origin and secret, so the cookie it sets is one the
 * app's instance, which the gates read through, accepts.
 */
const db = primaryCoreDb();

/**
The terms' version in these tests, as if published (the shipped draft is not).
*/
const PUBLISHED = 3;

const PASSWORD = ["request", "gates", "fixture"].join("-");

/**
The open sign-up the runners are made through, built when they are.
*/
function signingUp() {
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
    mail: recordingMail(),
    access: OPEN_ACCESS,
  });
}

const AUTH_REQUIRED = { code: "AUTH_REQUIRED" };
const LEAVING = { code: "ACCOUNT_LEAVING" };
const BEHIND = { code: "TERMS_NOT_ACCEPTED" };
const UNCONFIRMED = { code: "EMAIL_UNCONFIRMED" };

interface Runner {
  readonly userId: string;
  readonly headers: Headers;
}

/**
 * A runner signed in on a cookie of their own: confirmed or not, on the
 * published terms or behind them, leaving or not.
 */
async function runner(
  signUp: ReturnType<typeof signingUp>,
  options: Readonly<{
    confirmed: boolean;
    agreed: boolean;
    leaving?: boolean;
  }>,
): Promise<Runner> {
  const email = `gates-${newUlid().toLowerCase()}@example.test`;
  const { user: made } = await signUp.api.signUpEmail({
    body: { name: "", email, password: PASSWORD },
  });
  await db
    .update(user)
    .set({ emailVerified: options.confirmed })
    .where(eq(user.id, made.id));
  if (options.agreed) {
    await db
      .insert(termsAcceptances)
      .values({ userId: made.id, version: PUBLISHED, acceptedAt: 1 })
      .onConflictDoNothing();
  }
  const signedIn = await signUp.api.signInEmail({
    body: { email, password: PASSWORD },
    asResponse: true,
  });
  const cookie = (signedIn.headers.get("set-cookie") ?? "").split(";", 1)[0];
  if (options.leaving === true) {
    await db
      .insert(accountDeletions)
      .values({ userId: made.id, requestedAt: 1, purgeAfter: 2 });
  }
  return { userId: made.id, headers: new Headers({ cookie: cookie ?? "" }) };
}

const nobody = new Headers();

/**
The web's side, as `require-user.ts` hands it.
*/
const WEB = { session: requestSession, auth };

/**
 * The runners every test reads, signed up once, from inside the first
 * test to ask for them and never at load: Stryker counts code run at load
 * or in `beforeAll` as static, and a sign-up runs the rate limiter's
 * (design 283).
 */
async function signUpRunners() {
  const signUp = signingUp();
  const made = {
    confirmed: await runner(signUp, { confirmed: true, agreed: true }),
    unconfirmed: await runner(signUp, { confirmed: false, agreed: true }),
    behind: await runner(signUp, { confirmed: true, agreed: false }),
    leaving: await runner(signUp, {
      confirmed: true,
      agreed: true,
      leaving: true,
    }),
  };
  // A cookie for a real session, its signature not the app's.
  const forged = await runner(signUp, { confirmed: true, agreed: true });
  const unknown = new Headers({
    cookie: (forged.headers.get("cookie") ?? "").replace(
      /\.[^.]*$/u,
      ".forged",
    ),
  });
  return { ...made, unknown };
}

// Filled in place before each test, so nothing here is reassigned.
const confirmed: Runner = { userId: "", headers: new Headers() };
const unconfirmed: Runner = { userId: "", headers: new Headers() };
const behind: Runner = { userId: "", headers: new Headers() };
const leaving: Runner = { userId: "", headers: new Headers() };
const unknown = new Headers();
const signUps: { pending?: ReturnType<typeof signUpRunners> } = {};

beforeEach(async () => {
  signUps.pending ??= signUpRunners();
  const made = await signUps.pending;
  Object.assign(confirmed, made.confirmed);
  Object.assign(unconfirmed, made.unconfirmed);
  Object.assign(behind, made.behind);
  Object.assign(leaving, made.leaving);
  unknown.set("cookie", made.unknown.get("cookie") ?? "");
});

function gates(headers: Headers) {
  return gatesFor(() => headers, WEB, PUBLISHED);
}

describe("gatesFor — every session gate over a request's headers", () => {
  it("reads the headers when a gate is asked, not when the gates are made", async () => {
    let current = nobody;
    const made = gatesFor(() => current, WEB, PUBLISHED);
    current = confirmed.headers;
    await expect(made.optionalUserId()).resolves.toBe(confirmed.userId);
    current = unconfirmed.headers;
    await expect(made.requireUserId()).resolves.toBe(unconfirmed.userId);
  });

  it("reads a real session from the headers it is handed", async () => {
    await expect(gates(confirmed.headers).optionalUserId()).resolves.toBe(
      confirmed.userId,
    );
    // The same gates over other headers read another runner.
    await expect(gates(unconfirmed.headers).optionalUserId()).resolves.toBe(
      unconfirmed.userId,
    );
  });

  describe("requireUserId", () => {
    it("refuses nobody and a session nobody holds", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(gates(headers).requireUserId()).rejects.toMatchObject(
          AUTH_REQUIRED,
        );
      }
    });

    it("lets a runner on the terms through, confirmed or not", async () => {
      for (const { userId, headers } of [confirmed, unconfirmed]) {
        await expect(gates(headers).requireUserId()).resolves.toBe(userId);
      }
    });

    it("refuses a runner behind on the published terms, and one leaving", async () => {
      await expect(gates(behind.headers).requireUserId()).rejects.toMatchObject(
        BEHIND,
      );
      await expect(
        gates(leaving.headers).requireUserId(),
      ).rejects.toMatchObject(LEAVING);
    });

    it("reads the shipped terms when none are named, which nobody is behind on", async () => {
      await expect(
        gatesFor(() => behind.headers, WEB).requireUserId(),
      ).resolves.toBe(behind.userId);
    });
  });

  describe("verifiedUserId", () => {
    it("lets only a confirmed runner on the terms through", async () => {
      await expect(gates(confirmed.headers).verifiedUserId()).resolves.toBe(
        confirmed.userId,
      );
    });

    it("refuses each other runner with their own reason", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(gates(headers).verifiedUserId()).rejects.toMatchObject(
          AUTH_REQUIRED,
        );
      }
      await expect(
        gates(unconfirmed.headers).verifiedUserId(),
      ).rejects.toMatchObject(UNCONFIRMED);
      await expect(
        gates(behind.headers).verifiedUserId(),
      ).rejects.toMatchObject(BEHIND);
      await expect(
        gates(leaving.headers).verifiedUserId(),
      ).rejects.toMatchObject(LEAVING);
    });

    it("reads the shipped terms when none are named", async () => {
      await expect(
        gatesFor(() => behind.headers, WEB).verifiedUserId(),
      ).resolves.toBe(behind.userId);
    });
  });

  describe("optionalVerifiedUserId", () => {
    it("names only the viewer verifiedUserId lets through", async () => {
      await expect(
        gates(confirmed.headers).optionalVerifiedUserId(),
      ).resolves.toBe(confirmed.userId);
      for (const headers of [
        nobody,
        unknown,
        unconfirmed.headers,
        behind.headers,
        leaving.headers,
      ]) {
        await expect(
          gates(headers).optionalVerifiedUserId(),
        ).resolves.toBeUndefined();
      }
    });

    it("reads the shipped terms when none are named", async () => {
      await expect(
        gatesFor(() => behind.headers, WEB).optionalVerifiedUserId(),
      ).resolves.toBe(behind.userId);
    });
  });

  describe("requireUserIdBeforeTerms", () => {
    it("lets a runner behind on the terms through, confirmed or not", async () => {
      for (const { userId, headers } of [confirmed, unconfirmed, behind]) {
        await expect(gates(headers).requireUserIdBeforeTerms()).resolves.toBe(
          userId,
        );
      }
    });

    it("refuses nobody, a session nobody holds, and a runner leaving", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(
          gates(headers).requireUserIdBeforeTerms(),
        ).rejects.toMatchObject(AUTH_REQUIRED);
      }
      await expect(
        gates(leaving.headers).requireUserIdBeforeTerms(),
      ).rejects.toMatchObject(LEAVING);
    });
  });

  describe("requireUserIdWhileLeaving", () => {
    it("lets a runner leaving keep their account, and anyone signed in through", async () => {
      for (const { userId, headers } of [
        leaving,
        behind,
        confirmed,
        unconfirmed,
      ]) {
        await expect(gates(headers).requireUserIdWhileLeaving()).resolves.toBe(
          userId,
        );
      }
    });

    it("refuses nobody and a session nobody holds", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(
          gates(headers).requireUserIdWhileLeaving(),
        ).rejects.toMatchObject(AUTH_REQUIRED);
      }
    });

    it("refuses a runner whose purge has started, as nobody", async () => {
      const purging = await runner(signingUp(), {
        confirmed: true,
        agreed: true,
      });
      await db.insert(accountDeletions).values({
        userId: purging.userId,
        requestedAt: 1,
        purgeAfter: 2,
        purgeStartedAt: 3,
      });
      await expect(
        gates(purging.headers).requireUserIdWhileLeaving(),
      ).rejects.toMatchObject(AUTH_REQUIRED);
    });
  });

  describe("optionalUserId", () => {
    it("names whoever is signed in, whatever their standing", async () => {
      for (const { userId, headers } of [
        confirmed,
        unconfirmed,
        behind,
        leaving,
      ]) {
        await expect(gates(headers).optionalUserId()).resolves.toBe(userId);
      }
    });

    it("names nobody for no session, or one nobody holds", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(gates(headers).optionalUserId()).resolves.toBeUndefined();
      }
    });
  });

  describe("currentSessionId", () => {
    it("names the session the headers ride on", async () => {
      const [row] = await db
        .select({ id: session.id })
        .from(session)
        .where(eq(session.userId, confirmed.userId));
      expect(row?.id).toBeDefined();
      await expect(gates(confirmed.headers).currentSessionId()).resolves.toBe(
        row?.id,
      );
    });

    it("names none for no session, or one nobody holds", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(
          gates(headers).currentSessionId(),
        ).resolves.toBeUndefined();
      }
    });
  });

  describe("requireSignedInSince", () => {
    it("names the runner and when their session was made, behind on the terms or not", async () => {
      for (const { userId, headers } of [confirmed, behind]) {
        const [row] = await db
          .select({ createdAt: session.createdAt })
          .from(session)
          .where(eq(session.userId, userId));
        await expect(
          gates(headers).requireSignedInSince(),
        ).resolves.toStrictEqual({
          userId,
          signedInAt: Math.floor((row?.createdAt.getTime() ?? 0) / 1000),
        });
      }
    });

    it("refuses nobody, a session nobody holds, and a runner leaving", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(
          gates(headers).requireSignedInSince(),
        ).rejects.toMatchObject(AUTH_REQUIRED);
      }
      await expect(
        gates(leaving.headers).requireSignedInSince(),
      ).rejects.toMatchObject(LEAVING);
    });
  });

  describe("checkCurrentPassword", () => {
    it("checks the password of the runner the headers carry, behind on the terms or not", async () => {
      for (const { headers } of [confirmed, behind]) {
        await expect(
          gates(headers).checkCurrentPassword(PASSWORD),
        ).resolves.toStrictEqual({ status: "own" });
        expect(
          await refused("INVALID_PASSWORD", () =>
            gates(headers).checkCurrentPassword(`${PASSWORD}-not`),
          ),
        ).toStrictEqual({ status: "wrong" });
      }
    });

    it("refuses nobody, a session nobody holds, and a runner leaving, before any check", async () => {
      for (const headers of [nobody, unknown]) {
        await expect(
          gates(headers).checkCurrentPassword(PASSWORD),
        ).rejects.toMatchObject(AUTH_REQUIRED);
      }
      await expect(
        gates(leaving.headers).checkCurrentPassword(PASSWORD),
      ).rejects.toMatchObject(LEAVING);
    });
  });

  describe("changeCurrentPassword", () => {
    it("checks the current password over the headers it is handed", async () => {
      // The wrong one stops before any change: what this proves is that
      // the check reads these headers' session, which Better Auth's own
      // `verifyPassword` needs.
      expect(
        await refused("INVALID_PASSWORD", () =>
          gates(confirmed.headers).changeCurrentPassword(confirmed.userId, {
            currentPassword: `${PASSWORD}-not`,
            password: `${PASSWORD}-new`,
          }),
        ),
      ).toStrictEqual({ status: "wrong" });
    });

    it("throws for headers with no session, which Better Auth cannot check", async () => {
      await expect(
        gates(nobody).changeCurrentPassword(confirmed.userId, {
          currentPassword: PASSWORD,
          password: `${PASSWORD}-new`,
        }),
      ).rejects.toBeDefined();
    });
  });
});
