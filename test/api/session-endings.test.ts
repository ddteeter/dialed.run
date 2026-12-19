import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { session } from "../../src/db/schema-auth";
import { primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { requestAccountDeletion } from "../../src/modules/account/data/deletion";
import { apiDeps, serveApi } from "../../src/modules/api";
import { changeOwnPassword } from "../../src/modules/auth/change-password";
import { LIVE_SESSIONS_MAX } from "../../src/modules/auth/session-cap";
import { banUser } from "../../src/modules/safety/runners/bans";
import {
  account,
  accountMail,
  bearerFor,
  cookieFor,
  makeAccounts,
  PASSWORD,
} from "../auth/app-sessions";
import { fakeMail, owedTo } from "../email/helpers";
import { noPurge, purgeSpy } from "../purge-spy";

/**
 * Every ending reaches a bearer (design 370 §A3): what ends a runner's
 * sessions on the web ends the app's too, since both instances keep them
 * in the one table. Each test signs a runner in on both, holds the
 * bearer, ends the sessions the way the web does, and asks
 * `GET /v1/session` with the old bearer.
 */
const db = primaryCoreDb();

/**
The session token a bearer carries: the part before its signature.
*/
function bearerToken(bearer: string): string {
  return decodeURIComponent(bearer).split(".", 1)[0] ?? "";
}

const NEXT_PASSWORD = ["another", "long", "passphrase"].join("-");

/**
A runner signed in on both instances.
*/
async function onBoth() {
  const { userId, email } = await account();
  const bearer = await bearerFor(email);
  const cookie = await cookieFor(email);
  return { userId, email, bearer, headers: new Headers({ cookie }) };
}

/**
The code `GET /v1/session` answers `bearer` with, or `held`.
*/
async function heldBy(bearer: string): Promise<string> {
  const answered = await serveApi(
    new Request(`${API_ORIGIN}/v1/session`, {
      headers: { authorization: `Bearer ${bearer}` },
    }),
    apiDeps(),
  );
  if (answered.status === 200) return "held";
  const problem: unknown = await answered.json();
  return String(
    typeof problem === "object" && problem !== null && "code" in problem
      ? problem.code
      : answered.status,
  );
}

/**
`end` ends the runner's sessions; the bearer held before it and not after.
*/
async function expectEnded(
  runner: Awaited<ReturnType<typeof onBoth>>,
  end: () => Promise<unknown>,
): Promise<void> {
  expect(await heldBy(runner.bearer)).toBe("held");
  await end();
  expect(await heldBy(runner.bearer)).toBe("AUTH_REQUIRED");
}

describe("an ending of a runner's sessions on the web", () => {
  it("is Sign out everywhere", async () => {
    const runner = await onBoth();
    await expectEnded(runner, () =>
      makeAccounts().api.revokeSessions({ headers: runner.headers }),
    );
  });

  it("is a password reset", async () => {
    const runner = await onBoth();
    await expectEnded(runner, async () => {
      await makeAccounts().api.requestPasswordReset({
        body: { email: runner.email },
      });
      const sent = accountMail.calls.findLast(
        (call) => call.kind === "resetPassword" && call.email === runner.email,
      );
      await makeAccounts().api.resetPassword({
        body: { token: sent?.token ?? "", newPassword: NEXT_PASSWORD },
      });
    });
  });

  it("is a password change, which ends every session but the web's own", async () => {
    const runner = await onBoth();
    await expectEnded(runner, async () => {
      expect(
        await changeOwnPassword(
          {
            auth: makeAccounts(),
            db,
            userId: runner.userId,
            headers: runner.headers,
          },
          { currentPassword: PASSWORD, password: NEXT_PASSWORD },
        ),
      ).toStrictEqual({ status: "changed" });
    });
  });

  it("is a ban", async () => {
    const runner = await onBoth();
    const { userId: bannedBy } = await account();
    await expectEnded(runner, () =>
      banUser(
        { userId: runner.userId, reason: "spam", rule: "spam", bannedBy },
        noPurge,
      ),
    );
  });

  it("is the start of the account's deletion", async () => {
    const runner = await onBoth();
    const later = owedTo(fakeMail());
    const purge = purgeSpy();
    await expectEnded(runner, async () => {
      expect(
        await requestAccountDeletion(
          db,
          {
            userId: runner.userId,
            currentPassword: PASSWORD,
            checkPassword: () => Promise.resolve({ status: "own" }),
            signedInAt: nowSeconds(),
            idempotencyKey: newUlid(),
          },
          {
            ...later.owed,
            disconnectStrava: () => Promise.resolve(),
            purgeFor: () => purge.purge,
          },
        ),
      ).toMatchObject({ status: "scheduled" });
    });
  });

  it("is the per-account cap, which counts the web's sessions and the app's alike", async () => {
    const runner = await onBoth();
    // Newer sessions than the bearer's, up to the cap with the web's own;
    // the next sign-in on the web ends the oldest, the bearer's.
    // The bearer's is the oldest: a timestamp is kept to the second, so
    // two sign-ins in one second would tie, and the cap breaks a tie by id.
    const now = Date.now();
    await db
      .update(session)
      .set({ createdAt: new Date(now - 60_000) })
      .where(eq(session.token, bearerToken(runner.bearer)));
    // One row a statement: D1 binds at most a hundred values in one.
    const newer = Array.from({ length: LIVE_SESSIONS_MAX - 2 }, (_, index) =>
      db.insert(session).values({
        id: newUlid(),
        token: newUlid(),
        userId: runner.userId,
        createdAt: new Date(now + (index + 1) * 1000),
        updatedAt: new Date(now),
        expiresAt: new Date(now + 86_400_000),
      }),
    );
    const [first, ...rest] = newer;
    if (first !== undefined) await db.batch([first, ...rest]);
    await expectEnded(runner, () => cookieFor(runner.email));
  });
});
