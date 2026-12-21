import { describe, expect, it } from "vitest";

import { accountDeletions, userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import {
  sessionGateRefusals,
  type SessionGateName,
  type SessionRefusal,
} from "../../src/lib/contracts/api-v1/sessions";
import { newUlid } from "../../src/lib/ids";
import { runInD1Scope } from "../../src/lib/sql/d1-session";
import { acceptanceOf } from "../../src/modules/account/terms/terms-acceptance";
import { refusalOf } from "../../src/modules/auth/api-sessions/refusals";
import { auth } from "../../src/modules/auth/instance";
import { gatesFor } from "../../src/modules/auth/request-gates";
import { requestSession } from "../../src/modules/auth/session";
import { addAccount } from "../feed/helpers";

/**
 * `sessionGateRefusals()`, the OpenAPI document's word for what a
 * session row's gate refuses, held to the gates themselves: every gate
 * is asked for a runner in every standing a gate refuses, and what it
 * refused, in that order, is the table's row.
 */
const db = primaryCoreDb();

/**
The terms' version in this test, as if published.
*/
const PUBLISHED = 3;

interface Standing {
  readonly isConfirmed: boolean;
  readonly hasAgreed: boolean;
  readonly deletion?: "leaving" | "purging";
  readonly isSystem?: boolean;
}

/**
A runner in `standing`, as the session a gate reads.
*/
async function runnerIn(standing: Standing) {
  const userId = newUlid();
  await addAccount(userId, standing.isConfirmed);
  if (standing.hasAgreed) {
    await acceptanceOf(db, userId, PUBLISHED, 100, "page");
  }
  if (standing.deletion !== undefined) {
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: 1,
      purgeAfter: 2,
      ...(standing.deletion === "purging" && { purgeStartedAt: 3 }),
    });
  }
  if (standing.isSystem === true) {
    await db.insert(userProfiles).values({ userId, systemAccount: true });
  }
  return {
    user: { id: userId },
    session: { id: newUlid(), createdAt: new Date() },
  };
}

/**
 * Every standing a gate refuses, each once, in the order the gates ask:
 * nobody signed in, leaving, purging, behind on the terms, an address
 * not confirmed, a system account. Built on call.
 */
async function standings() {
  const agreed = { isConfirmed: true, hasAgreed: true };
  return [
    // Nobody signed in, as the web's reader reads a request with no cookie.
    await requestSession(new Headers()),
    await runnerIn({ ...agreed, deletion: "leaving" }),
    await runnerIn({ ...agreed, deletion: "purging" }),
    await runnerIn({ isConfirmed: true, hasAgreed: false }),
    await runnerIn({ isConfirmed: false, hasAgreed: true }),
    await runnerIn({ ...agreed, isSystem: true }),
  ];
}

/**
What `name` refused of `sessions`, each code once, in their order.
*/
async function refusedBy(
  name: SessionGateName,
  sessions: Awaited<ReturnType<typeof standings>>,
): Promise<readonly SessionRefusal[]> {
  const refused = new Set<SessionRefusal>();
  for (const session of sessions) {
    const gates = gatesFor(
      () => new Headers(),
      { session: () => Promise.resolve(session), auth },
      PUBLISHED,
    );
    try {
      await runInD1Scope(undefined, () => gates[name]());
    } catch (error) {
      const code = refusalOf(error);
      if (code === undefined) throw error;
      refused.add(code);
    }
  }
  return [...refused];
}

/**
Every gate a session row may name.
*/
const GATES: readonly SessionGateName[] = [
  "requireUserId",
  "verifiedUserId",
  "requireUserIdBeforeTerms",
  "requireUserIdWhileLeaving",
];

describe("sessionGateRefusals", () => {
  it.each(GATES)("is what %s refuses, in the order it asks", async (name) => {
    const sessions = await standings();

    await expect(refusedBy(name, sessions)).resolves.toStrictEqual(
      sessionGateRefusals()[name],
    );
  });

  it("names every gate a session row may, and no other", () => {
    expect(Object.keys(sessionGateRefusals())).toStrictEqual(GATES);
  });
});
