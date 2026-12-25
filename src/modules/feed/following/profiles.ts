/**
 * Profiles (G own / H someone else's). Public at MVP — a documented
 * privacy decision (design doc "Open questions"), not an oversight: the
 * other-profile query strips everything but display info + recent public
 * entries (no aggregates, no offset translation).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  userProfiles,
} from "../../../db/schema-core";
import { coreDb } from "../../../env";
import {
  garmentNamesByIds,
  observationsForEntries,
  observationsForRuns,
  recentOwnEntries,
  unitsFor,
  countWhere,
  runnersVisibleTo,
  outfitEntriesSelect,
} from "../conditions";
import { readInChunks } from "../../../lib/chunked";
import { proseDayLabel, runDayOf } from "../../../lib/dates";
import { tallyOf, topByCount } from "../../../lib/top-by-count";
import {
  bandsAscending,
  countedVerdictsOf,
  tallyJudged,
  type CoverageBand,
} from "../consensus";
import { followedSince, followerCount, followingCount } from "./follows";
import { lookUpHandle } from "../../account/handles";
import {
  isUnderReviewForAuthor,
  publiclyVisibleEntry,
} from "../../safety/rules";
import { pinPrimary } from "../../../lib/sql/d1-session";
import { columnWhere } from "../../../lib/sql/keyed-read";
import type { Units } from "../../../lib/contracts";
import type { Conditions } from "../../../lib/contracts";

function db() {
  return coreDb();
}

const RECENT_LIMIT = 20;

/**
 * What `observationsForRuns` keys a run's weather on: its id, place, start
 * and span. One projection for H's rows and G's next step.
 */
const RUN_OBSERVATION_KEY = {
  id: runs.id,
  lat: runs.lat,
  lng: runs.lng,
  startedAt: runs.startedAt,
  durationS: runs.durationS,
};

export interface OwnProfile {
  userId: string;
  username: string | undefined;
  cityLabel: string | undefined;
  thermalLevel: number | undefined;
  followerCount: number;
  followingCount: number;
  entryCount: number;
  /**
  Every run logged, entry or not — G's first count (round 22, "G New
  account"), and what decides whether G is on day one.
  */
  runCount: number;
  coverage: CoverageBand[];
  mostWornItems: { itemId: string; name: string; wearCount: number }[];
  /**
  The viewer's own units: a recent row's distance and temperature are
  measured values, rendered in them.
  */
  units: Units;
  /**
  G's Recent entries rows as round 35 #53b draws them: "Sat, Aug 29 · 8.2
  mi" for the link, the tag and "41° · OVERCAST" on the meta line.
  */
  recentEntries: {
    entryId: string;
    createdAt: number;
    /**
    The run's day where it was run, as H dates the same rows (R-96).
    */
    day: string;
    distanceM: number;
    indoor: boolean;
    conditions: Conditions | undefined;
    /**
    Hidden from everyone else pending review: G marks it as the card does
    (round 28 #6, round 29 #4).
    */
    underReview: boolean;
    /**
    The run's verdict, −2..+2, or none yet: R55·210's row says it.
    */
    verdict: number | null;
  }[];
  /**
  R55·209f: the latest run, while the runner has runs and no kit on any
  of them — G's one next step. Absent otherwise.
  */
  nextStep?: { runId: string; conditions: Conditions | undefined } | undefined;
}

/**
 * Bands ascending by floor. The caller tracks the min/max floor it saw
 * while building `bands` so this never needs to iterate the map's keys to
 * sort them (no in-memory `.sort()`, per house lint rule).
 */

export async function ownProfile(userId: string): Promise<OwnProfile> {
  // Their own runs' weather, never older than their last write (D-123).
  pinPrimary("weather");
  const database = db();
  const [profile] = await database
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);

  const profileEntries = await recentOwnEntries(database, userId);
  const recent = profileEntries.slice(0, RECENT_LIMIT);
  // Only the rows shown carry their conditions. Coverage counts what the
  // Call tab's ladder and the Call count, the settled copies in core
  // (#1659), so it needs no weather of its own.
  const observations = await observationsForEntries(database, recent);
  const units = await unitsFor(database, userId);

  const tally = tallyJudged(
    await countedVerdictsOf(database, userId),
    units.temp,
  );

  const entryIds = profileEntries.map((e) => e.id);
  // In chunks: the history is up to 200 entries, past D1's 100-parameter
  // cap for one statement.
  const itemRows = await readInChunks(entryIds, (chunk) =>
    database
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(inArray(outfitEntryItems.entryId, chunk)),
  );
  const wearCounts = tallyOf(itemRows.map((row) => row.itemId));
  const topItemIds = topByCount(wearCounts, 5).map(([itemId]) => itemId);
  const nameById = await garmentNamesByIds(database, topItemIds, {
    withBrand: true,
  });

  const [followers, following, runCount] = await Promise.all([
    followerCount(userId),
    followingCount(userId),
    // `runs_user_started` leads with the user, so this counts from the
    // index alone — the same shape the follow counts take.
    countWhere(database, runs, eq(runs.userId, userId)),
  ]);

  return {
    userId,
    username: profile?.username ?? undefined,
    cityLabel: profile?.cityLabel ?? undefined,
    thermalLevel: profile?.thermalLevel ?? undefined,
    followerCount: followers,
    followingCount: following,
    entryCount: profileEntries.length,
    runCount,
    coverage: bandsAscending(tally),
    mostWornItems: topItemIds.map((itemId) => ({
      itemId,
      name: nameById.get(itemId) ?? "[removed item]",
      wearCount: wearCounts.get(itemId) ?? 0,
    })),
    units,
    recentEntries: recent.map((e) => {
      const conditions = observations.get(e.runId);
      return {
        entryId: e.id,
        createdAt: e.createdAt,
        day: runDayOf(
          e.startedAt,
          conditions?.timeZone,
          profile?.timeZone,
          proseDayLabel,
        ),
        distanceM: e.distanceM,
        indoor: e.indoor,
        conditions,
        verdict: e.verdict,
        underReview: isUnderReviewForAuthor({ ...e, userId }, userId),
      };
    }),
    // With no entries, the latest run if there is one: no run, no step.
    nextStep:
      profileEntries.length === 0
        ? await lastRunWithNoKit(database, userId)
        : undefined,
  };
}

/**
 * R55·209f: the runner's latest run, for G's one next step while they
 * have runs but no kit on any. Its conditions, if the weather has them,
 * say what the closet would start learning about. The latest by start, on
 * `runs_user_started`: one index probe.
 */
async function lastRunWithNoKit(
  database: DrizzleD1Database,
  userId: string,
): Promise<OwnProfile["nextStep"]> {
  const [run] = await database
    .select(RUN_OBSERVATION_KEY)
    .from(runs)
    .where(eq(runs.userId, userId))
    .orderBy(desc(runs.startedAt))
    .limit(1);
  if (run === undefined) return undefined;
  const observed = await observationsForRuns([run]);
  return { runId: run.id, conditions: observed.get(run.id) };
}

export interface OtherProfile {
  userId: string;
  username: string | null;
  cityLabel: string | null;
  recentPublicEntries: {
    entryId: string;
    /**
     * The run's day where it was run — its observation's zone, else the
     * runner's own place's, else UTC — as the public profile dates the
     * same kits (R-96; owner 2026-11-05, round 46 107d).
     */
    day: string;
    verdict: number | null;
    /**
    R55·210: the row G draws for the same run, distance and conditions.
    */
    distanceM: number;
    indoor: boolean;
    conditions: Conditions | undefined;
  }[];
  /**
  The viewer's own units: the rows' distances and temperatures are
  measured values, rendered in them.
  */
  units: Units;
}

/**
The runner as `viewerId` may see them, or no row: a banned runner, one in a
block pair with the viewer, or one whose profile the viewer reported (D-68)
answers with nothing — the same answer as a runner who does not exist, so
the page reads as not found rather than as "there is someone here you may
not see". All of it in SQL, a primary-key read plus index probes. A
statement so a test can read its plan.
*/
export function visibleRunnerStatement(
  database: DrizzleD1Database,
  userId: string,
  viewerId: string,
) {
  return runnersVisibleTo(
    database,
    viewerId,
    eq(userProfiles.userId, userId),
  ).limit(1);
}

/**
H's entries: the runner's, through the viewer-aware form of the one
visibility rule, so what the viewer reported drops out too — in SQL and
ahead of the `LIMIT` (FEED-7, R-107/R-108).

Rhyme with consensus.ts's function of the same name, not a copy: this one
is a single runner's most-recent page — ordered, LIMITed. Consensus's is
every runner's unbounded window for an aggregate, deliberately unordered
and un-LIMITed (see that file's module doc: a LIMIT there hid real
matches behind a busy afternoon elsewhere, PR #102 review). Merging the
two callers would recouple exactly what that PR pulled apart — but the
`select`/`from` skeleton under both is shared once, via
`outfitEntriesSelect` (entries-query.ts), rather than retyped here.
*/
export function recentPublicEntriesStatement(
  database: DrizzleD1Database,
  userId: string,
  viewerId: string,
) {
  return outfitEntriesSelect(
    database,
    {
      id: outfitEntries.id,
      createdAt: outfitEntries.createdAt,
      verdict: outfitEntries.verdict,
      distanceM: runs.distanceM,
      indoor: runs.indoor,
      // The run's place, start and span, to date it where it was run.
      run: RUN_OBSERVATION_KEY,
    },
    and(eq(outfitEntries.userId, userId), publiclyVisibleEntry(viewerId)),
  )
    .innerJoin(runs, eq(runs.id, outfitEntries.runId))
    .orderBy(desc(outfitEntries.createdAt))
    .limit(RECENT_LIMIT);
}

/**
The runner's handle and nothing else, for H by id's redirect —
which needs a name to send the viewer to, not twenty entries to throw
away. The same gate as H, so the redirect never names a runner H would
refuse.
*/
export async function visibleRunnerHandle(
  userId: string,
  viewerId: string,
): Promise<{ username: string | null } | undefined> {
  const [row] = await visibleRunnerStatement(db(), userId, viewerId);
  return row;
}

/**
H v1: public info + recent PUBLIC entries only — no aggregates, and only a
runner `visibleRunnerStatement` lets the viewer see.
*/
export async function otherProfile(
  userId: string,
  viewerId: string,
): Promise<OtherProfile | undefined> {
  const database = db();
  const [profile] = await visibleRunnerStatement(database, userId, viewerId);
  if (!profile) return undefined;

  const entries = await recentPublicEntriesStatement(
    database,
    userId,
    viewerId,
  );
  const [observed, [runnerZone], units] = await Promise.all([
    observationsForRuns(entries.map((e) => e.run)),
    columnWhere(
      database,
      userProfiles,
      userProfiles.timeZone,
      eq(userProfiles.userId, userId),
    ),
    unitsFor(database, viewerId),
  ]);

  return {
    userId,
    username: profile.username,
    cityLabel: profile.cityLabel,
    units,
    recentPublicEntries: entries.map((e) => {
      const conditions = observed.get(e.run.id);
      return {
        entryId: e.id,
        // G's prose day, so one row reads the same on both (R55·210).
        day: runDayOf(
          e.run.startedAt,
          conditions?.timeZone,
          runnerZone,
          proseDayLabel,
        ),
        verdict: e.verdict,
        distanceM: e.distanceM,
        indoor: e.indoor,
        conditions,
      };
    }),
  };
}

/**
What H (`/feed/u/<handle>`) answers (round 26 #7): the runner who holds it now, the
viewer themself, or a handle somebody used to hold — which says "This
runner changed their name." and never who they are now, because a
redirect would link the old handle to the new one (decision D-56) — or
one whose runner's account was deleted, which says only "This runner
isn't here." (decision D-82).
*/
export type ProfileAtHandle =
  | {
      readonly kind: "runner";
      readonly profile: OtherProfile;
      /**
      When the viewer followed them, which their Unfollow is held to
      (#1831); nothing while they don't.
      */
      readonly followedAt: number | undefined;
    }
  | { readonly kind: "own" }
  | { readonly kind: "changed" }
  | { readonly kind: "gone" };

/**
What H (`/feed/u/<handle>`) answers for a handle with nobody behind it the viewer may
see: the answer a deleted account's old handle gets.
*/
const NOBODY_HERE = { kind: "gone" } as const;

/**
`gone` for a deleted runner's old handle, and the same `gone` for a handle
nobody has held and for one whose holder the viewer may not see (banned,
unconfirmed, leaving, a block either way, or reported by them). Round 28
#11 covers "purged, deleted and never-existed handles on purpose, so no one
can tell them apart" — and the server function is where a prober reads the
answer, so they are one answer here, not merged later by the route.
*/
export async function profileAtHandle(
  viewerId: string,
  handle: string,
): Promise<ProfileAtHandle> {
  const found = await lookUpHandle(db(), handle);
  if (found === undefined) return NOBODY_HERE;
  if (found.kind !== "current") return found;
  if (found.userId === viewerId) return { kind: "own" };
  const profile = await otherProfile(found.userId, viewerId);
  if (profile === undefined) return NOBODY_HERE;
  return {
    kind: "runner",
    profile,
    followedAt: await followedSince(viewerId, found.userId),
  };
}
