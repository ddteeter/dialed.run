import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import {
  moderationActions,
  reports,
  userProfiles,
} from "../../src/db/schema-core";
import { profileReportReasons } from "../../src/lib/contracts/report-reasons";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  ACCOUNTS_PAGE,
  accountCount,
  listAccounts,
} from "../../src/modules/account/access/accounts";
import { removalStatements } from "../../src/modules/safety/rules";
import {
  runnersAmong,
  type RunnersFilter,
} from "../../src/modules/safety/runners/runners";
import { core, measure } from "../feed/feed-scaling";
import { addAccount, deleteAllFrom, NOW } from "../feed/helpers";
import {
  aloneThenBeside,
  expectUnmoved,
  insertInChunks,
  resetForTableSize,
  seedOtherRunners,
} from "../feed/table-size";

/**
 * Design 334 part 2 (#565): the Desk's runner list, its first page with
 * no filter, beside five hundred and then a thousand accounts. It reads
 * `ACCOUNTS_PAGE` accounts newest first through `user_created_at`, which
 * #565 added; before it, each page scanned every account and sorted them.
 * Checked once with the index dropped, and failed.
 *
 * Its filters (Reported, Closed, Flagged), each page and each count, read
 * the rows that name their accounts through the filter's own index, and
 * find each account by its key (#1602). Before, each walked every account
 * with a lookup a filter. Each was checked once with its index dropped
 * (`reports_subject`, `user_profiles_banned_at`), and failed; Flagged
 * reads the removals, which the other accounts here have none of.
 */

beforeEach(async () => {
  await resetForTableSize();
  await deleteAllFrom(core(), [reports, moderationActions]);
});

/**
The first page, no filter, no search.
*/
async function firstPage() {
  return listAccounts(core(), {});
}

describe("the Desk's runner list beside a thousand accounts", () => {
  it("listAccounts' first page reads the same rows (user_created_at)", async () => {
    await seedOtherRunners(500);
    const half = await measure(firstPage);
    await seedOtherRunners(500);
    const beside = await measure(firstPage);

    expect(half.result).toHaveLength(ACCOUNTS_PAGE);
    expect(beside.result).toHaveLength(ACCOUNTS_PAGE);
    expect(beside.counts.core).toBe(half.counts.core);
    expect(beside.counts.coreRowsRead).toBe(half.counts.coreRowsRead);
  });
});

/**
 * Other runners, each with a kit someone reported: the reports table grows
 * with the accounts, by reports no runner filter names.
 */
async function othersReported(count: number): Promise<void> {
  const { userIds, entryIds } = await seedOtherRunners(count);
  await insertInChunks(
    reports,
    entryIds.map((entryId, index) => ({
      id: newUlid(),
      reporterId: userIds[(index + 1) % count] ?? "",
      subjectType: "entry" as const,
      subjectId: entryId,
      reason: "spam" as const,
      createdAt: NOW,
    })),
  );
}

/**
 * One account each filter holds: reported on its profile, closed, and
 * flagged by an intimate-image removal no decision followed.
 */
const inFilter: Readonly<
  Record<
    Exclude<RunnersFilter["filter"], "all">,
    (userId: string) => Promise<void>
  >
> = {
  reported: async (userId) => {
    await core().insert(reports).values({
      id: newUlid(),
      reporterId: newUlid(),
      subjectType: "profile",
      subjectId: userId,
      reason: profileReportReasons[0].value,
      createdAt: NOW,
    });
  },
  closed: async (userId) => {
    await core()
      .insert(userProfiles)
      .values({
        userId,
        username: `closed_${userId.slice(-8).toLowerCase()}`,
        bannedAt: NOW,
      });
  },
  flagged: async (userId) => {
    await core().insert(moderationActions).values({
      id: newUlid(),
      actorId: "desk",
      action: "remove",
      subjectType: "photo",
      subjectId: newUlid(),
      subjectOwnerId: userId,
      reason: removalStatements.intimate,
      createdAt: NOW,
    });
  },
};

describe("the Desk's runner filters beside a thousand accounts (#1602)", () => {
  it.each(["reported", "closed", "flagged"] as const)(
    "%s: its page and its count read the same rows",
    async (filter) => {
      const userId = newUlid();
      await addAccount(userId, true);
      await inFilter[filter](userId);
      const among = runnersAmong(filter);
      const read = async () => {
        const page = await listAccounts(core(), { among });
        return {
          page: page.map((account) => account.userId),
          count: await accountCount(core(), among),
        };
      };

      const measured = await aloneThenBeside(read, othersReported);

      expect(measured.alone.result).toStrictEqual({
        page: [userId],
        count: 1,
      });
      expectUnmoved(measured);
    },
  );
});

/**
 * Each query a read sends, in order, as the D1 client logged it.
 */
function recordingDb() {
  const seen: { sql: string; params: unknown[] }[] = [];
  const client = drizzle(env.DIALED_CORE, {
    logger: {
      logQuery(sql, params) {
        seen.push({ sql, params });
      },
    },
  });
  return { client, seen };
}

/**
 * The first steps of a query's plan: the filter's rows, then the account
 * each names.
 */
async function leadOf(query: {
  sql: string;
  params: unknown[];
}): Promise<string[]> {
  const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${query.sql}`)
    .bind(...query.params)
    .all<{ detail: string }>();
  return plan.results.map((row) => row.detail).slice(0, 4);
}

describe("the Desk's runner filters, as planned (#1602)", () => {
  it.each([
    [
      "reported",
      "SEARCH reports USING COVERING INDEX reports_subject (subject_type=?)",
    ],
    [
      "closed",
      "SEARCH user_profiles USING INDEX user_profiles_banned_at (banned_at>?)",
    ],
  ] as const)(
    "%s: its page and its count read the filter's rows first, then each account by its key",
    async (filter, itsIndex) => {
      const { client, seen } = recordingDb();
      const among = runnersAmong(filter);

      await listAccounts(client, { among });
      await accountCount(client, among);

      const [page, counted] = seen;
      expect(seen).toHaveLength(2);
      expect(await leadOf(page ?? { sql: "", params: [] })).toStrictEqual([
        "CO-ROUTINE matched",
        itsIndex,
        "SCAN matched",
        "SEARCH user USING INDEX sqlite_autoindex_user_1 (id=?)",
      ]);
      expect(await leadOf(counted ?? { sql: "", params: [] })).toStrictEqual([
        "CO-ROUTINE matched",
        itsIndex,
        "SCAN matched",
        "SEARCH user USING COVERING INDEX sqlite_autoindex_user_1 (id=?)",
      ]);
    },
  );
});
