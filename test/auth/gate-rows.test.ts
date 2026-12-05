import { describe, expect, it } from "vitest";

import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { runInD1Scope, scopeOutcome } from "../../src/lib/sql/d1-session";
import {
  acceptTerms,
  acceptanceOf,
} from "../../src/modules/account/terms/terms-acceptance";
import {
  agreedUserId,
  confirmedUserId,
  confirmedViewerId,
} from "../../src/modules/auth/terms-gate";
import { addAccount } from "../feed/helpers";

/**
 * #565, design 334: each gate's rows are read once per request. A
 * stronger gate's rows serve a weaker one, never the reverse, and a write
 * to core sends the next gate back to the database.
 *
 * Counted with the request's own tally, so what is measured is what the
 * query report counts.
 */
const db = primaryCoreDb();

const PUBLISHED = 3;

/**
The terms gate's batch and the verification gate's, in statements.
*/
const AGREED = 3;
const CONFIRMED = 5;

function sessionOf(userId: string) {
  return { user: { id: userId } };
}

/**
A confirmed runner, with an account, who accepted the current terms.
*/
async function runner(): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, true);
  await acceptanceOf(db, userId, PUBLISHED, 100, "page");
  return userId;
}

/**
Statements the request has run so far.
*/
function statementsSoFar(): number {
  return scopeOutcome().queries?.statements ?? -1;
}

/**
`work` as one tallied request.
*/
function inRequest<T>(work: () => Promise<T>): Promise<T> {
  return runInD1Scope(undefined, work, { tallyAs: "/gate-rows" });
}

describe("the gates' rows, per request", () => {
  it("are read once for two terms gates", async () => {
    const userId = await runner();
    const counts = await inRequest(async () => {
      const session = sessionOf(userId);
      await expect(agreedUserId(db, session, PUBLISHED)).resolves.toBe(userId);
      const first = statementsSoFar();
      await expect(agreedUserId(db, session, PUBLISHED)).resolves.toBe(userId);
      return [first, statementsSoFar()];
    });
    expect(counts).toEqual([AGREED, AGREED]);
  });

  it("are read once for two gates asking at the same moment", async () => {
    const userId = await runner();
    const count = await inRequest(async () => {
      const session = sessionOf(userId);
      await Promise.all([
        agreedUserId(db, session, PUBLISHED),
        agreedUserId(db, session, PUBLISHED),
      ]);
      return statementsSoFar();
    });
    expect(count).toBe(AGREED);
  });

  it("are read once for two verification gates, either door", async () => {
    const userId = await runner();
    const counts = await inRequest(async () => {
      const session = sessionOf(userId);
      await expect(confirmedUserId(db, session, PUBLISHED)).resolves.toBe(
        userId,
      );
      const first = statementsSoFar();
      await expect(confirmedViewerId(db, session, PUBLISHED)).resolves.toBe(
        userId,
      );
      return [first, statementsSoFar()];
    });
    expect(counts).toEqual([CONFIRMED, CONFIRMED]);
  });

  it("serve the terms gate from the verification gate's", async () => {
    const userId = await runner();
    const counts = await inRequest(async () => {
      const session = sessionOf(userId);
      await confirmedUserId(db, session, PUBLISHED);
      const first = statementsSoFar();
      await expect(agreedUserId(db, session, PUBLISHED)).resolves.toBe(userId);
      return [first, statementsSoFar()];
    });
    expect(counts).toEqual([CONFIRMED, CONFIRMED]);
  });

  it("do not serve the verification gate from the terms gate's", async () => {
    const userId = newUlid();
    // Accepted, but no account: the terms gate lets them through and the
    // verification gate must not, so its answer shows which rows it read.
    await acceptanceOf(db, userId, PUBLISHED, 100, "page");
    const counts = await inRequest(async () => {
      const session = sessionOf(userId);
      await expect(agreedUserId(db, session, PUBLISHED)).resolves.toBe(userId);
      const first = statementsSoFar();
      await expect(
        confirmedUserId(db, session, PUBLISHED),
      ).rejects.toMatchObject({ code: "EMAIL_UNCONFIRMED" });
      const second = statementsSoFar();
      await expect(
        confirmedViewerId(db, session, PUBLISHED),
      ).resolves.toBeUndefined();
      return [first, second, statementsSoFar()];
    });
    expect(counts).toEqual([AGREED, AGREED + CONFIRMED, AGREED + CONFIRMED]);
  });

  it("are read again after the request writes, so a write is never read stale", async () => {
    const userId = newUlid();
    await addAccount(userId, true);
    await inRequest(async () => {
      const session = sessionOf(userId);
      await expect(agreedUserId(db, session, PUBLISHED)).rejects.toMatchObject({
        code: "TERMS_NOT_ACCEPTED",
      });
      expect(await acceptTerms(db, userId, PUBLISHED, PUBLISHED)).toBe(
        "accepted",
      );
      await expect(agreedUserId(db, session, PUBLISHED)).resolves.toBe(userId);
    });
  });

  it("are decided afresh, against the terms of the moment", async () => {
    const userId = newUlid();
    await addAccount(userId, true);
    await acceptanceOf(db, userId, PUBLISHED - 1, 100, "page");
    await inRequest(async () => {
      const session = sessionOf(userId);
      await expect(agreedUserId(db, session, PUBLISHED - 1)).resolves.toBe(
        userId,
      );
      await expect(agreedUserId(db, session, PUBLISHED)).rejects.toMatchObject({
        code: "TERMS_NOT_ACCEPTED",
      });
    });
  });

  it("are a runner's own", async () => {
    const one = await runner();
    const other = await runner();
    const count = await inRequest(async () => {
      await agreedUserId(db, sessionOf(one), PUBLISHED);
      await agreedUserId(db, sessionOf(other), PUBLISHED);
      return statementsSoFar();
    });
    expect(count).toBe(2 * AGREED);
  });

  it("are read again in the next request", async () => {
    const userId = await runner();
    const read = () =>
      inRequest(async () => {
        await agreedUserId(db, sessionOf(userId), PUBLISHED);
        return statementsSoFar();
      });
    expect(await read()).toBe(AGREED);
    expect(await read()).toBe(AGREED);
  });
});
