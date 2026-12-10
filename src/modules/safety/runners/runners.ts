/**
 * Desk · Runners, "D8" (round 27 #22): every account, searchable by handle
 * or email, filtered to All / Reported / Closed.
 *
 * **Safety reads only what is safety's.** The accounts come from
 * `modules/account` (`listAccounts`) and the run counts from `modules/runs`
 * (`runCountsOf`); what this adds is the filter, as the rows that name
 * its accounts, read from the filter's own table and index (#1602), and
 * each row's reports and state. The route's server function wires the three together, because
 * account reaches `ops`, which reaches safety — an import from here would
 * be a cycle.
 *
 * **Reports here count only reports on the name or profile** (#22), so the
 * number says whether the account itself is the problem, not whether one
 * of their photos was.
 */
import { and, count, eq, inArray, isNotNull } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  accountDeletions,
  reports,
  userProfiles,
} from "../../../db/schema-core";
import { readInChunks } from "../../../lib/chunked";
import { maskedAddress } from "../../email";
import { runCountsOf } from "../../runs";

import { flaggedAmong, flaggedAtOf } from "./account-flags";

type Db = ReturnType<typeof drizzle<Record<string, never>>>;

/**
 * Round 27's D8 STATE. `PENDING DELETE`: the runner asked to delete the
 * account and its purge has not run (PR#126-1). Closed wins over it as
 * the state: a closed account is hidden whether or not it is leaving. A
 * closed account that is leaving is still purged on its date (SA-L09), so
 * the row says that too (`DeskRunner.isLeaving`).
 */
export type RunnerState = "ACTIVE" | "PENDING DELETE" | "CLOSED";

/**
What account hands the Desk for each row (`AccountRow` in `modules/account`).
*/
export interface ListedAccount {
  userId: string;
  username: string | undefined;
  email: string;
  joinedAt: number;
}

/**
 * A deletion waiting on the account, whatever its state: when it was
 * asked for, when the purge comes, who scheduled it (round 64 #373:
 * `under_18` is the Desk's age closure), and when its purge started, once
 * it has (#1285): nothing can stop it then, Reopen included.
 */
export interface DeskDeletion {
  requestedAt: number;
  purgeAfter: number;
  cause: "asked" | "under_18";
  purgeStartedAt: number | undefined;
}

/**
 * A closed account's deletion link (round 64 #372): when it runs out,
 * whether it was used, and when it was read (#1469). Account reads it
 * (`deletionLinksOf`), and the route's server function hands it in, as
 * it does the accounts.
 */
export interface DeskDeletionLink {
  expiresAt: number;
  isUsed: boolean;
  readAt: number;
}

export interface DeskRunner extends ListedAccount {
  runs: number;
  reports: number;
  state: RunnerState;
  deletion: DeskDeletion | undefined;
  banReason: string | undefined;
  /**
   * When the account was closed, in epoch seconds, or `undefined` while it
   * is open. Reopen sends it back, and the lift is held to it (#1346).
   */
  bannedAt: number | undefined;
  /**
  The address as the Desk's deletion-link ask names it (round 64 #372).
  */
  maskedEmail: string;
  deletionLink: DeskDeletionLink | undefined;
  /**
   * When an intimate-image removal of theirs last flagged the account
   * for a decision (D-161 1); absent when no flag is open.
   */
  flaggedAt: number | undefined;
}

export interface RunnersFilter {
  query?: string | undefined;
  filter: "all" | "reported" | "flagged" | "closed";
}

const onProfile = eq(reports.subjectType, "profile");

/**
 * The rows that name a filter's accounts, as account's `listAccounts` and
 * `accountCount` take them (`AccountsAmong` in `modules/account`).
 */
export interface RunnersAmong {
  readonly table: SQLiteTable;
  readonly userId: SQLiteColumn;
  readonly where: SQL | undefined;
}

/**
 * D8's filter as the rows that name its accounts, each read through its
 * own index (#1602): Reported, the reports on a profile
 * (`reports_subject`); Closed, the banned profiles
 * (`user_profiles_banned_at`); Flagged, the removals that flag their
 * owner (`account-flags.ts`). All is no filter at all.
 */
export function runnersAmong(
  filter: RunnersFilter["filter"],
): RunnersAmong | undefined {
  return filterAmong[filter]?.();
}

const filterAmong: Readonly<
  Record<RunnersFilter["filter"], (() => RunnersAmong) | undefined>
> = {
  all: undefined,
  reported: () => ({
    table: reports,
    userId: reports.subjectId,
    where: onProfile,
  }),
  flagged: flaggedAmong,
  closed: () => ({
    table: userProfiles,
    userId: userProfiles.userId,
    where: isNotNull(userProfiles.bannedAt),
  }),
};

/**
How many accounts each of D8's filters holds, for the filter links.
*/
export type RunnerCounts = Readonly<Record<RunnersFilter["filter"], number>>;

/**
 * Round 28 #8: every filter link carries its whole-table count, whatever
 * is searched. `countOf` is account's `accountCount`, handed in by the
 * route's server function (an import from here would be a cycle), and each
 * count reads the filter's own rows, so a count and its list cannot
 * disagree.
 */
export async function runnerCounts(
  countOf: (among: RunnersAmong | undefined) => Promise<number>,
): Promise<RunnerCounts> {
  const [all, reported, closed, flagged] = await Promise.all([
    countOf(runnersAmong("all")),
    countOf(runnersAmong("reported")),
    countOf(runnersAmong("closed")),
    countOf(runnersAmong("flagged")),
  ]);
  return { all, reported, closed, flagged };
}

/**
 * Each listed account with its runs, its profile reports, its state and
 * any open flag, in the order the accounts came: five reads over at most a
 * page of ids, each in chunks under D1's 100-parameter cap. No accounts,
 * no reads.
 */
export async function deskRunners(
  db: Db,
  accounts: readonly ListedAccount[],
  linksOf: (
    userIds: readonly string[],
  ) => Promise<[string, DeskDeletionLink][]>,
): Promise<DeskRunner[]> {
  const ids = accounts.map((account) => account.userId);
  const [runCounts, reportCounts, profiles, leaving, flags, links] =
    await Promise.all([
      readInChunks(ids, async (chunk) => runCountsOf(db, chunk)),
      readInChunks(ids, async (chunk) =>
        db
          .select({ userId: reports.subjectId, reports: count() })
          .from(reports)
          .where(and(onProfile, inArray(reports.subjectId, chunk)))
          .groupBy(reports.subjectId),
      ),
      readInChunks(ids, async (chunk) =>
        db
          .select({
            userId: userProfiles.userId,
            bannedAt: userProfiles.bannedAt,
            banReason: userProfiles.banReason,
          })
          .from(userProfiles)
          .where(inArray(userProfiles.userId, chunk)),
      ),
      // The whole claim: a primary-key seek, at most one row a runner.
      readInChunks(ids, async (chunk) =>
        db
          .select()
          .from(accountDeletions)
          .where(inArray(accountDeletions.userId, chunk)),
      ),
      readInChunks(ids, async (chunk) => [...(await flaggedAtOf(db, chunk))]),
      readInChunks(ids, linksOf),
    ]);
  const runsOf = new Map<string, number>();
  for (const row of runCounts) runsOf.set(row.userId, row.runs);
  const reportsOf = new Map<string, number>();
  for (const row of reportCounts) reportsOf.set(row.userId, row.reports);
  const profileOf = new Map<string, (typeof profiles)[number]>();
  for (const row of profiles) profileOf.set(row.userId, row);
  const deletionOf = new Map(
    leaving.map((row) => [
      row.userId,
      {
        requestedAt: row.requestedAt,
        purgeAfter: row.purgeAfter,
        cause: row.cause,
        purgeStartedAt: row.purgeStartedAt ?? undefined,
      },
    ]),
  );
  const flaggedAt = new Map(flags);
  const linkOf = new Map(links);
  return accounts.map((account) => {
    const profile = profileOf.get(account.userId);
    const deletion = deletionOf.get(account.userId);
    return {
      ...account,
      runs: runsOf.get(account.userId) ?? 0,
      reports: reportsOf.get(account.userId) ?? 0,
      state: stateOf(
        typeof profile?.bannedAt === "number",
        deletion !== undefined,
      ),
      deletion,
      banReason: profile?.banReason ?? undefined,
      bannedAt: profile?.bannedAt ?? undefined,
      maskedEmail: maskedAddress(account.email),
      deletionLink: linkOf.get(account.userId),
      flaggedAt: flaggedAt.get(account.userId),
    };
  });
}

/**
Closed, then leaving, then active (`RunnerState`).
*/
function stateOf(isClosed: boolean, isLeaving: boolean): RunnerState {
  if (isClosed) return "CLOSED";
  return isLeaving ? "PENDING DELETE" : "ACTIVE";
}
