import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";
import { deletionLinksOf } from "../../src/modules/account/data/deletion-link";
import { maskedAddress } from "../../src/modules/email";

import { user } from "../../src/db/schema-auth";
import {
  accountDeletions,
  emailVerifications,
  entryPhotos,
  moderationActions,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { entryPhotoKeyFor } from "../../src/lib/entry-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { listAccounts } from "../../src/modules/account/access";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import {
  flaggedAtOf,
  flaggedCountOf,
  keepAccount,
} from "../../src/modules/safety/runners/account-flags";
import { banUser, unbanUser } from "../../src/modules/safety/runners/bans";
import { removalStatements } from "../../src/modules/safety/rules/contracts";
import type { ModerationAction } from "../../src/modules/safety/rules/moderation-actions";
import {
  deskRunners,
  runnersAmong,
  type RunnersFilter,
} from "../../src/modules/safety/runners/runners";
import { noPurge } from "../purge-spy";
import { makeEntry, makeRun, makeUser, resetSafetyTables } from "./helpers";

/**
 * D-161 (1): an upheld intimate-image removal flags the poster's account
 * on D8 until an operator decides (Keep, Close or Reopen). Derived from
 * `moderation_actions`, so these tests write what the Desk writes.
 */

function core() {
  return drizzle(env.DIALED_CORE);
}

async function runner(email: string): Promise<string> {
  const userId = await makeUser({
    username: email.slice(0, email.indexOf("@")),
  });
  await core()
    .insert(user)
    .values({
      id: userId,
      name: userId,
      email,
      emailVerified: true,
      createdAt: new Date(1000 * 1000),
      updatedAt: new Date(1000 * 1000),
    });
  return userId;
}

/**
An audit row as the Desk writes one, at `createdAt`.
*/
async function recorded(
  ownerId: string,
  action: ModerationAction,
  reason: string,
  createdAt: number,
): Promise<void> {
  const isAccount = ["ban", "unban", "keep"].includes(action);
  await core()
    .insert(moderationActions)
    .values({
      id: newUlid(),
      actorId: "op",
      action,
      subjectType: isAccount ? "profile" : "photo",
      subjectId: isAccount ? ownerId : newUlid(),
      subjectOwnerId: ownerId,
      reason,
      createdAt,
    });
}

const INTIMATE = removalStatements.intimate;

function quiet(): void {
  // No path here reports to Sentry.
}

async function flaggedAt(userId: string): Promise<number | undefined> {
  const flags = await flaggedAtOf(core(), [userId]);
  return flags.get(userId);
}

async function flaggedCount(): Promise<number> {
  const [row] = await flaggedCountOf(core());
  return row?.rows ?? 0;
}

async function listed(filter: RunnersFilter["filter"]) {
  const accounts = await listAccounts(core(), {
    query: undefined,
    among: runnersAmong(filter),
  });
  return deskRunners(core(), accounts, async (chunk) =>
    deletionLinksOf(core(), chunk),
  );
}

beforeEach(async () => {
  await resetSafetyTables();
  await core().delete(accountDeletions);
  await core().delete(emailVerifications);
  await core().delete(user);
});

describe("an intimate-image removal flags its poster (D-161 1)", () => {
  it("flags the owner of an intimate removal, at its time", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);

    expect(await flaggedAt(poster)).toBe(500);
    expect(await flaggedCount()).toBe(1);
  });

  it("flags a takedown, and one with the Desk's notice after the words", async () => {
    const one = await runner("one@example.com");
    const two = await runner("two@example.com");
    await recorded(one, "takedown", INTIMATE, 500);
    await recorded(two, "remove", `${INTIMATE} — from a takedown request`, 600);

    expect(await flaggedAt(one)).toBe(500);
    expect(await flaggedAt(two)).toBe(600);
    expect(await flaggedCount()).toBe(2);
  });

  it("dates the count by its earliest undecided removal, whatever order they were recorded in (R55·196)", async () => {
    const later = await runner("later@example.com");
    const earlier = await runner("earlier@example.com");
    // Recorded later-first, so neither the first row nor the max is it.
    await recorded(later, "remove", INTIMATE, 900);
    await recorded(earlier, "remove", INTIMATE, 400);
    await recorded(later, "takedown", INTIMATE, 700);

    expect(await flaggedCountOf(core())).toStrictEqual([
      { rows: 2, oldest: 400 },
    ]);
  });

  it("has no oldest when nobody is flagged", async () => {
    const [row] = await flaggedCountOf(core());
    expect(row?.rows).toBe(0);
    // SQL's NULL for an empty min, which Today reads as absent.
    expect(row).toHaveProperty("oldest");
    expect(row?.oldest ?? undefined).toBeUndefined();
  });

  it("flags nobody for another reason, or for a quarantine", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", removalStatements.explicit, 500);
    await recorded(poster, "quarantine", INTIMATE, 500);
    await recorded(poster, "remove", `the photo: ${INTIMATE}`, 500);

    expect(await flaggedAt(poster)).toBeUndefined();
    expect(await flaggedCount()).toBe(0);
  });

  it("names the latest open removal, and counts the account once", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await recorded(poster, "remove", INTIMATE, 700);

    expect(await flaggedAt(poster)).toBe(700);
    expect(await flaggedCount()).toBe(1);
  });

  it.each(["keep", "ban", "unban"] as const)(
    "is cleared by a %s at or after the removal",
    async (action) => {
      const poster = await runner("poster@example.com");
      await recorded(poster, "remove", INTIMATE, 500);
      await recorded(poster, action, "decided", 500);

      expect(await flaggedAt(poster)).toBeUndefined();
      expect(await flaggedCount()).toBe(0);
    },
  );

  it("is not cleared by a decision from before the removal, or a rename", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "keep", "decided", 400);
    await recorded(poster, "rename", "Offensive or sexual", 600);
    await recorded(poster, "remove", INTIMATE, 500);

    expect(await flaggedAt(poster)).toBe(500);
  });

  it("is not cleared by a decision on someone else's account", async () => {
    const poster = await runner("poster@example.com");
    const other = await runner("other@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await recorded(other, "keep", "decided", 600);

    expect(await flaggedAt(poster)).toBe(500);
  });

  it("flags again on a later removal after a Keep", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await keepAccount(core(), poster, "op", 500);
    expect(await flaggedAt(poster)).toBeUndefined();

    const later = nowSeconds() + 60;
    await recorded(poster, "remove", INTIMATE, later);
    expect(await flaggedAt(poster)).toBe(later);
  });

  it("records Keep account as the operator's decision on the profile", async () => {
    const poster = await runner("poster@example.com");
    await keepAccount(core(), poster, "op", 500);

    const rows = await core().select().from(moderationActions);
    expect(rows).toStrictEqual([
      expect.objectContaining({
        actorId: "op",
        action: "keep",
        subjectType: "profile",
        subjectId: poster,
        subjectOwnerId: poster,
        reason: "Kept after an intimate-image removal",
      }),
    ]);
  });

  it("answers nothing for no accounts named", async () => {
    expect([...(await flaggedAtOf(core(), []))]).toStrictEqual([]);
  });
});

/**
A photo on a shared kit of `author`'s, stored as an upload stores it.
*/
async function postedPhoto(author: string) {
  const runId = await makeRun({ userId: author });
  const entryId = await makeEntry({
    userId: author,
    runId,
    audience: "runners",
  });
  const photoId = newUlid();
  const key = entryPhotoKeyFor(author, entryId, photoId);
  await env.MEDIA.put(key, new Uint8Array([1, 2, 3]));
  await core()
    .insert(entryPhotos)
    .values({ id: photoId, entryId, photoKey: key, position: 0 });
  return photoId;
}
describe("the flag from a real Remove (feed's moderateContent)", () => {
  it("flags the poster of a photo removed as intimate, and not as spam", async () => {
    const poster = await runner("poster@example.com");
    const spammer = await runner("spammer@example.com");
    for (const [author, reason] of [
      [poster, "intimate"],
      [spammer, "spam"],
    ] as const) {
      await moderateContent(
        primaryCoreDb(),
        {
          actorId: "op",
          action: "remove",
          subjectType: "photo",
          subjectId: await postedPhoto(author),
          reason,
        },
        quiet,
      );
    }

    expect(await flaggedAt(poster)).toBeTypeOf("number");
    expect(await flaggedAt(spammer)).toBeUndefined();
  });
});

describe("D8 Runners: state and flag (PR#126-1, D-161 1)", () => {
  it("reads each account's deletion link, who scheduled its deletion, and its masked address (round 64)", async () => {
    const sent = await runner("sent@example.com");
    const age = await runner("age@example.com");
    await core().insert(emailVerifications).values({
      userId: sent,
      purpose: "delete",
      email: "sent@example.com",
      tokenHash: "hash",
      expiresAt: 500,
      usedAt: 400,
    });
    await core().insert(accountDeletions).values({
      userId: age,
      requestedAt: 3,
      purgeAfter: 4,
      cause: "under_18",
      purgeStartedAt: 5,
    });

    const readFrom = nowSeconds();
    const all = await listed("all");
    const rows = new Map(all.map((row) => [row.userId, row]));
    expect(rows.get(sent)?.deletionLink).toMatchObject({
      expiresAt: 500,
      isUsed: true,
    });
    expect(rows.get(sent)?.deletionLink?.readAt).toBeGreaterThanOrEqual(
      readFrom,
    );
    expect(rows.get(age)?.deletionLink).toBeUndefined();
    // A started purge too (#1285): the panel offers no Reopen over it.
    expect(rows.get(age)?.deletion).toStrictEqual({
      requestedAt: 3,
      purgeAfter: 4,
      cause: "under_18",
      purgeStartedAt: 5,
    });
    expect(rows.get(sent)?.maskedEmail).toBe(maskedAddress("sent@example.com"));
  });

  it("reads PENDING DELETE from a deletion request, and CLOSED over it", async () => {
    const LEAVING_ROW = {
      requestedAt: 1,
      purgeAfter: 2,
      cause: "asked",
      purgeStartedAt: undefined,
    };
    const leaving = await runner("leaving@example.com");
    const closed = await runner("closed@example.com");
    const active = await runner("active@example.com");
    await core()
      .insert(accountDeletions)
      .values([
        { userId: leaving, requestedAt: 1, purgeAfter: 2 },
        { userId: closed, requestedAt: 1, purgeAfter: 2 },
      ]);
    await banUser(
      { userId: closed, reason: "Spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );

    const rows = await listed("all");
    const states = new Map(rows.map((row) => [row.userId, row.state]));
    expect(states).toStrictEqual(
      new Map([
        [leaving, "PENDING DELETE"],
        [closed, "CLOSED"],
        [active, "ACTIVE"],
      ]),
    );
    expect(
      new Map(rows.map((row) => [row.userId, row.deletion])),
    ).toStrictEqual(
      new Map([
        [leaving, LEAVING_ROW],
        [closed, LEAVING_ROW],
        [active, undefined],
      ]),
    );
  });

  it("carries the flag on the row, and filters to flagged accounts", async () => {
    const poster = await runner("poster@example.com");
    const kept = await runner("kept@example.com");
    await runner("plain@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await recorded(kept, "remove", INTIMATE, 500);
    await recorded(kept, "keep", "decided", 600);

    const all = await listed("all");
    expect(
      new Map(all.map((row) => [row.userId, row.flaggedAt])),
    ).toStrictEqual(
      new Map([
        [poster, 500],
        [kept, undefined],
        [
          all.find((row) => row.email === "plain@example.com")?.userId,
          undefined,
        ],
      ]),
    );
    const flagged = await listed("flagged");
    expect(flagged.map((row) => row.userId)).toStrictEqual([poster]);
  });

  it("clears the flag through the Desk's own unban", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await banUser(
      { userId: poster, reason: "Serious", rule: "explicit", bannedBy: "op" },
      noPurge,
    );
    await unbanUser(poster, "op");

    expect(await listed("flagged")).toStrictEqual([]);
  });

  it("records no Reopen, and leaves the flag, on an account that was not closed", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);

    await unbanUser(poster, "op");

    const unbans = await core()
      .select()
      .from(moderationActions)
      .where(eq(moderationActions.action, "unban"));
    expect(unbans).toStrictEqual([]);
    expect(await flaggedAt(poster)).toBe(500);
  });
});

describe("Keep account holds to the flag the page showed", () => {
  it("clears the flag shown, and records the Keep", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);

    expect(await keepAccount(core(), poster, "op", 500)).toBe("kept");
    expect(await flaggedAt(poster)).toBeUndefined();
  });

  it("clears nothing, and records nothing, when a removal flagged the account after the page was read", async () => {
    const poster = await runner("poster@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await recorded(poster, "withdrawn", INTIMATE, 501);

    expect(await keepAccount(core(), poster, "op", 500)).toBe("flagged_since");
    expect(await flaggedAt(poster)).toBe(501);
    const keeps = await core()
      .select()
      .from(moderationActions)
      .where(eq(moderationActions.action, "keep"));
    expect(keeps).toStrictEqual([]);
  });

  it("is not held back by another account's later removal", async () => {
    const poster = await runner("poster@example.com");
    const other = await runner("other@example.com");
    await recorded(poster, "remove", INTIMATE, 500);
    await recorded(other, "remove", INTIMATE, 900);

    expect(await keepAccount(core(), poster, "op", 500)).toBe("kept");
    expect(await flaggedAt(poster)).toBeUndefined();
  });
});

describe("the flag's reads (D-161 1)", () => {
  it("looks a removal's decision up through moderation_actions_subject, as account_decision", async () => {
    const { sql, params } = flaggedCountOf(core()).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    // Today's count is a scan (the doc comment says so); each removal's
    // decision is a probe of the profile's audit rows. Since R55·196 it
    // also reads `created_at` for the oldest, which the owner index does
    // not cover, so the scan is of the table and the distinct count takes
    // a temp tree: a read made once a day and when the Desk opens.
    expect(plan.results.map((row) => row.detail)).toStrictEqual([
      "USE TEMP B-TREE FOR count(DISTINCT)",
      "SCAN moderation_actions",
      "CORRELATED SCALAR SUBQUERY 1",
      "SEARCH account_decision USING INDEX moderation_actions_subject (subject_type=? AND subject_id=?)",
    ]);
  });
});
