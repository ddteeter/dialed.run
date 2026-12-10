/**
 * Every account, for the Desk (task 128 · D8, round 27 #22): the one read
 * of `user` beside a runner's own, so the Desk lists accounts through the
 * module that owns them rather than reading Better Auth's table itself.
 *
 * **Sized for the Desk, not the feed.** D8's own header reads 412
 * ACCOUNTS; the list is capped at `ACCOUNTS_PAGE` rows, newest first.
 * Search is a prefix on the handle, which `user_profiles_username_nocase`
 * serves, or on the email. What the Desk adds to each row — runs, reports,
 * whether it is closed — is its own, and so is its filter, which arrives
 * as the rows that name its accounts (`AccountsAmong`).
 *
 * **A filter is read from its own table** (#1602). Its accounts are the
 * outer loop (`CROSS JOIN` keeps SQLite from turning it), each found in
 * `user` by its key, so a page and its count read the rows the filter
 * matches, not every account until a hundred match.
 */
import { and, count, desc, eq, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { user } from "../../../db/schema-auth";
import { userProfiles } from "../../../db/schema-core";

type Db = ReturnType<typeof drizzle>;

export interface AccountRow {
  userId: string;
  username: string | undefined;
  email: string;
  /**
  Epoch seconds.
  */
  joinedAt: number;
}

/**
 * The rows that name a filter's accounts (D8's Reported, Closed and
 * Flagged): the account's id in `userId`, on the rows of `table` that
 * `where` keeps, read through the index that serves it. An account named
 * twice is listed once.
 */
export interface AccountsAmong {
  readonly table: SQLiteTable;
  readonly userId: SQLiteColumn;
  readonly where: SQL | undefined;
}

/**
 * Which accounts to list: a prefix typed into the search box, and the
 * caller's filter. No filter is every account.
 */
export interface AccountsQuery {
  query?: string | undefined;
  among?: AccountsAmong | undefined;
}

/**
The most rows one read returns.
*/
export const ACCOUNTS_PAGE = 100;

/**
 * A handle or an address that begins with what was typed, any case, with
 * or without the "@" in front of a handle. By position, not by `LIKE`: D1
 * refuses a `LIKE` pattern over 50 bytes, and the box takes an address of
 * up to 254 characters. A typed `%` or `_` is then a character like any
 * other, with nothing to escape. Handles are stored lowercased; an address
 * is compared lowercased, so neither side could use an index either way.
 */
function matching(query: string | undefined) {
  // An empty query needs no guard of its own: `instr` finds "" at 1, so it
  // matches every row, exactly as no filter does.
  if (query === undefined) return;
  const prefix = query.replace(/^@/u, "").toLowerCase();
  return or(
    sql`instr(${userProfiles.username}, ${prefix}) = 1`,
    sql`instr(LOWER(${user.email}), ${prefix}) = 1`,
  );
}

/**
The distinct accounts a filter names, as a table to read them from.
*/
function matched(db: Db, among: AccountsAmong) {
  return db
    .selectDistinct({
      userId: sql<string>`${among.userId}`.as("matched_user_id"),
    })
    .from(among.table)
    .where(among.where)
    .as("matched");
}

const accountColumns = {
  userId: user.id,
  username: userProfiles.username,
  email: user.email,
  joinedAt: user.createdAt,
};

/**
 * A page of accounts, newest first: every account through
 * `user_created_at`, or a filter's, read from its own rows.
 */
function accountsPage(db: Db, { query, among }: AccountsQuery) {
  if (among === undefined) {
    return db
      .select(accountColumns)
      .from(user)
      .leftJoin(userProfiles, eq(userProfiles.userId, user.id))
      .where(matching(query));
  }
  const accounts = matched(db, among);
  return db
    .select(accountColumns)
    .from(accounts)
    .crossJoin(user)
    .leftJoin(userProfiles, eq(userProfiles.userId, user.id))
    .where(and(eq(user.id, accounts.userId), matching(query)));
}

export async function listAccounts(
  db: Db,
  filter: AccountsQuery,
): Promise<AccountRow[]> {
  const rows = await accountsPage(db, filter)
    .orderBy(desc(user.createdAt))
    .limit(ACCOUNTS_PAGE);
  return rows.map((row) => ({
    userId: row.userId,
    username: row.username ?? undefined,
    email: row.email,
    joinedAt: Math.floor(row.joinedAt.getTime() / 1000),
  }));
}

/**
 * How many accounts there are: every one, or a filter's — the same
 * `among` `listAccounts` takes, so D8's filter counts (round 28 #8) read
 * the very filter the list does, and only the rows it matches.
 */
export async function accountCount(
  db: Db,
  among?: AccountsAmong,
): Promise<number> {
  if (among === undefined) return db.$count(user);
  const accounts = matched(db, among);
  const [row] = await db
    .select({ accounts: count() })
    .from(accounts)
    .crossJoin(user)
    .where(eq(user.id, accounts.userId));
  return row?.accounts ?? 0;
}
