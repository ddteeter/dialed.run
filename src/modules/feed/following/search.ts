/**
 * Runner search: prefix match on `user_profiles.username`, public
 * profiles only (all profiles are public at MVP — see design doc), served
 * by the NOCASE expression index.
 *
 * Round 22's item 15 ruling draws the row as avatar, name and a Follow
 * pill inline, so each result carries whether the viewer already follows
 * them — one covering-index read for the whole page, not one per row. The
 * viewer is never a result: following yourself is not a thing.
 *
 * Nor is a banned runner, or anyone in a block pair with the viewer
 * (FEED-7, R-107): W2 says a blocked runner cannot find you in search and
 * you will not see them there. Both in the `WHERE`, ahead of the `LIMIT`,
 * so twenty hidden matches cannot leave an empty page that looks real.
 * Nor, for the viewer alone, a runner whose profile they reported (D-68).
 */
import { and, count, eq, inArray, min, ne, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { follows, outfitEntries, userProfiles } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { canStartAHandle, normalizeUsername } from "../../../lib/contracts";
import { publiclyVisibleEntry } from "../../safety/rules";
import { runnersVisibleTo } from "../conditions";

const RESULT_LIMIT = 20;

/**
 * `typed` as a LIKE prefix that matches only itself: `_` is in nearly
 * every handle and is LIKE's any-one-character, so unescaped `maya_` would
 * find `mayax`. It is the only wildcard to escape: `typed` already passed
 * `canStartAHandle`, so it holds no `%` and no `\`.
 */
function likePrefix(typed: string): string {
  const escaped = typed.replaceAll("_", String.raw`\_`);
  return `${escaped}%`;
}

export interface SearchResult {
  userId: string;
  username: string;
  /**
  When the viewer followed them, which their Unfollow is held to (#1831);
  nothing while they don't.
  */
  followedAt: number | undefined;
  /**
   * R55·217's second line, "41 RUNS · SINCE OCT 2026": the runner's
   * shared runs this viewer may see, and when the first of them was. Only
   * shared entries, as every count a stranger is shown is (CLAUDE.md,
   * Sharing): a private run is nobody's number.
   */
  sharedRuns: number;
  /**
   * The first shared entry's time, or nothing with none.
   */
  sharedSince: number | undefined;
}

/**
 * The read behind search, as a statement so a test can read its plan: the
 * prefix off `user_profiles_username_nocase`, and the block pair two
 * primary-key probes per candidate.
 */
export function searchStatement(
  database: DrizzleD1Database,
  viewerId: string,
  typed: string,
) {
  return runnersVisibleTo(
    database,
    viewerId,
    and(
      // ESCAPE with an ASCII character keeps SQLite's LIKE optimisation,
      // so the prefix is still served by the NOCASE index.
      sql`${userProfiles.username} LIKE ${likePrefix(typed)} ESCAPE '\\'`,
      ne(userProfiles.userId, viewerId),
    ),
  ).limit(RESULT_LIMIT);
}

export async function searchRunners(
  viewerId: string,
  prefix: string,
): Promise<SearchResult[]> {
  // The handle as it is stored: no "@", no spaces, lowercased — the field
  // shows "@" before a handle, so a runner may well type one.
  const typed = normalizeUsername(prefix);
  // Nothing, or more than a handle could hold, finds nobody: answered
  // here, which also keeps the LIKE pattern under D1's 50 bytes.
  if (!canStartAHandle(typed)) return [];
  const database = coreDb();
  const rows = await searchStatement(database, viewerId, typed);
  // in-list-bounded -- searchStatement reads at most RESULT_LIMIT runners
  const found = rows.map((row) => row.userId);
  const followedAmongFound = and(
    eq(follows.followerId, viewerId),
    inArray(follows.followeeId, found),
  );
  const followed = await database
    .select({ userId: follows.followeeId, at: follows.createdAt })
    .from(follows)
    .where(followedAmongFound);
  const followedAt = new Map(followed.map((row) => [row.userId, row.at]));
  // Equivalent mutants, both on the same idea: a `LIKE` never matches
  // NULL, so the filter cannot drop a row and the raw rows already have
  // the shape below. It is here because the column is nullable and the
  // result type promises a name — a compiler-driven guard, not a runtime
  // one.
  // Block pair, not `next-line`: prettier wraps this expression across
  // several lines, and a `next-line` directive only ever covers the first.
  //
  // The `restore` sits after the closing brace because Stryker reads
  // directives from a node's *leading* comments, and a comment on the last
  // line before `}` leads no node — it is the previous statement's
  // trailing comment. (guardrails 0.6.0 sanction-placement)
  const tallies = await sharedTallies(database, viewerId, found);
  // Stryker disable ConditionalExpression,MethodExpression
  return rows.filter(isNamed).map((r) => ({
    userId: r.userId,
    username: r.username,
    followedAt: followedAt.get(r.userId),
    sharedRuns: tallies.get(r.userId)?.runs ?? 0,
    sharedSince: tallies.get(r.userId)?.first ?? undefined,
  }));
}
// Stryker restore ConditionalExpression,MethodExpression

/**
 * Each found runner's shared entries the viewer may see: how many, and
 * the first one's time. One grouped read over at most a page of runners,
 * on `entries_user_shared_created` (with none found, drizzle's empty
 * `inArray` is `false`, and the read answers nothing).
 */
async function sharedTallies(
  database: DrizzleD1Database,
  viewerId: string,
  userIds: readonly string[],
): Promise<Map<string, { runs: number; first: number | null }>> {
  const rows = await database
    .select({
      userId: outfitEntries.userId,
      runs: count(),
      first: min(outfitEntries.createdAt),
    })
    .from(outfitEntries)
    .where(
      and(
        inArray(outfitEntries.userId, [...userIds]),
        publiclyVisibleEntry(viewerId),
      ),
    )
    .groupBy(outfitEntries.userId);
  return new Map(rows.map((row) => [row.userId, row]));
}

function isNamed<T extends { username: string | null }>(
  row: T,
): row is T & { username: string } {
  // Stryker disable next-line ConditionalExpression
  return row.username !== null;
}
