/**
 * The handle (task 126, ACC-1; round 26 #7; decision D-41): the one
 * writer of `user_profiles.username`, the reserved list, the suggestion,
 * and the lookup `/@old` needs.
 *
 * The shape rule is `usernameSchema` in `lib/contracts.ts`, shared with the
 * form. What is here is what only the server can know: whether a handle is
 * free, and whether it is one nobody may have.
 */
import type { PrimaryCoreDb } from "../../../env";
import {
  and,
  desc,
  eq,
  getTableName,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle } from "drizzle-orm/d1";

import {
  accountDeletions,
  notifications,
  userProfiles,
  usernameHistory,
} from "../../../db/schema-core";
import { profileCacheTags, type PurgeTags } from "../../../lib/cache-tags";
import {
  RENAME_CAP,
  RENAME_WINDOW_DAYS,
  USERNAME_MAX_LENGTH,
  usernameSchema,
} from "../../../lib/contracts";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { homeZoneOf, type ViewerZone } from "../../../lib/dates";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import {
  isProfaneHandle,
  readBackDigits,
} from "../../../lib/contracts/profanity";
import { followRowsNaming, followRowsOpeningWith } from "../../notifications";
import { keyedTarget, keyRow } from "../../ops/create-keys";
import { claimLimit, Uncounted } from "../../ops/limits";
import { purgePublicPages } from "../../ops/public-web";
import { isPlaceholderHandle } from "../../safety/runners";
import type { ScreenHandle } from "./handle-screen";
import { currentTermsVersion, termsStanding } from "../terms";

type Db = ReturnType<typeof drizzle>;

/**
A nullable column cleared on an UPDATE (`lib/sql/sql-null`: drizzle drops an `undefined` set-value).
*/
const CLEARED = orSqlNull(undefined);

/**
 * Handles nobody may claim, whatever the case (the audit's §5 list plus the
 * product's own nouns and the usual impersonations). Compared after
 * `usernameSchema` has lowercased the handle — the way the unique index
 * compares. The words in `RESERVED_WITHIN` below are refused anywhere in a
 * handle, themselves included, so they are not repeated here.
 */
const RESERVED_EXACT: ReadonlySet<string> = new Set([
  "abuse",
  "api",
  "help",
  "legal",
  "mod",
  "mods",
  "official",
  "operator",
  "privacy",
  "root",
  "security",
  "staff",
  "support",
  "system",
  "team",
]);

/**
 * Names that may not appear anywhere inside a handle: `dialed_team` and
 * `strava_support` impersonate as well as the bare word does. Short on
 * purpose — every entry also refuses innocent handles that contain it.
 */
const RESERVED_WITHIN: readonly string[] = [
  "admin",
  "dialed",
  "moderator",
  "strava",
];

/**
 * Whether nobody may hold this handle: a reserved name or one of its
 * obvious disguises (underscores dropped, digits read back as letters —
 * `adm1n`, `d_i_a_l_e_d`), or a word on the vendored list
 * (`lib/contracts/profanity.ts`). Takes the stored (lowercased) form.
 */
export function isReservedHandle(handle: string): boolean {
  const isReserved = readBackDigits(handle.replaceAll("_", "")).some(
    (spelling) =>
      RESERVED_EXACT.has(spelling) ||
      RESERVED_WITHIN.some((word) => spelling.includes(word)),
  );
  return isReserved || isProfaneHandle(handle);
}

/**
 * Whether `handle` is held by someone other than `userId`: as a current
 * handle, or as one they gave up (an old handle is never reclaimable by
 * anyone else — the design doc's reason) — or as one a moderator locked,
 * which nobody may take, its former holder included.
 *
 * **Why only the profile read says NOCASE** (R-121). `user_profiles` keeps
 * its handle under a NOCASE expression index, so its reads use
 * `sameHandle` to agree with that index and be served by it. The history's
 * `username` is a plain primary key, which compares bytes, and every
 * lookup on it in this file is `=`. That is the same answer, not a gap:
 * every handle reaching either table has been through `usernameSchema`,
 * which lowercases it, so two spellings that NOCASE would call equal are
 * already the same bytes. A NOCASE lookup on the history would also stop
 * its primary key serving the read.
 */
async function isHeldByAnother(
  db: Db,
  userId: string,
  handle: string,
): Promise<boolean> {
  const heldNow = and(sameHandle(handle), ne(userProfiles.userId, userId));
  const heldBefore = and(
    eq(usernameHistory.username, handle),
    or(ne(usernameHistory.userId, userId), isNotNull(usernameHistory.lockedAt)),
  );
  const [current, retired] = await db.batch([
    holdersNow(db, heldNow),
    holdersBefore(db, heldBefore),
  ]);
  return current.length > 0 || retired.length > 0;
}

/**
 * `username = ?` as the unique index compares, NOCASE — so the read and
 * the index agree about what "the same handle" means, and the read is
 * served by the index.
 */
function sameHandle(handle: string) {
  return sql`${userProfiles.username} = ${handle} COLLATE NOCASE`;
}

/**
 * Who holds a handle now, among the rows `where` picks — at most one.
 */
function holdersNow(db: Db, where: SQL | undefined) {
  return db
    .select({ userId: userProfiles.userId })
    .from(userProfiles)
    .where(where)
    .limit(1);
}

/**
 * Who gave a handle up, among the rows `where` picks — at most one.
 */
function holdersBefore(db: Db, where: SQL | undefined) {
  return db
    .select({ userId: usernameHistory.userId })
    .from(usernameHistory)
    .where(where)
    .limit(1);
}

/**
 * Whether this runner could take `handle` right now.
 */
async function isFreeFor(
  db: Db,
  userId: string,
  handle: string,
): Promise<boolean> {
  return (
    !isReservedHandle(handle) && !(await isHeldByAnother(db, userId, handle))
  );
}

/**
 * Running words a suggestion may end in, before any digit (owner,
 * 2026-09-27: never the city, which told every runner who saw a taken
 * handle's suggestion where its owner runs).
 */
const SUGGESTION_WORDS = ["runs", "miles"];

/**
 * The digits a suggestion may end in, 2 to 9: "maya2" reads as the second
 * maya, and there is no first.
 */
const SUGGESTION_DIGITS = Array.from({ length: 8 }, (_, index) =>
  String(index + 2),
);

/**
 * `base` with `suffix` after it, the base cut short enough that the whole
 * stays inside the handle's 20 characters.
 */
function withSuffix(base: string, suffix: string): string {
  return `${base.slice(0, USERNAME_MAX_LENGTH - suffix.length)}${suffix}`;
}

/**
 * **One real, free suggestion** (round 26 #7: "We never show a list"): the
 * typed handle plus a running word, or else plus a digit. `undefined` when
 * none of those is free — a suggestion we would refuse is worse than none.
 */
async function suggestionFor(
  db: Db,
  userId: string,
  handle: string,
): Promise<string | undefined> {
  // Never a placeholder's shape, which the claim would refuse (SA-L12).
  const candidates = [
    ...SUGGESTION_WORDS.map((word) => withSuffix(handle, `_${word}`)),
    ...SUGGESTION_DIGITS.map((digit) => withSuffix(handle, digit)),
  ].filter((candidate) => !isPlaceholderHandle(candidate));
  for (const candidate of candidates) {
    if (await isFreeFor(db, userId, candidate)) return candidate;
  }
  return undefined;
}

/**
 * What claiming came to. A taken handle carries its suggestion, which the
 * form puts into the one sentence the board draws.
 */
export type HandleClaim =
  | { readonly kind: "claimed"; readonly username: string }
  | {
      readonly kind: "too_often";
      /**
       * When the next change is allowed: the moment enough of the counted
       * renames leave the window (R60, #820). On the runner's own clock.
       */
      readonly until: number;
      readonly viewer: ViewerZone;
    }
  | {
      readonly kind: "taken";
      readonly username: string;
      readonly suggestion: string | undefined;
    }
  | {
      /**
       * Past the hour's handle claims (`HANDLE_CLAIMS_PER_HOUR`): nothing
       * was asked or written. `until` is when the hour ends, on the
       * runner's own clock.
       */
      readonly kind: "busy";
      readonly until: number;
      readonly viewer: ViewerZone;
    };

/**
 * D1's answer to a write that broke the handle's unique index — here, a
 * second runner claiming the same handle between our read and our write.
 * **Only that index**: any other UNIQUE failure is a fault, not a taken
 * handle, and telling a runner their own handle is taken would be a lie.
 * SQLite names the column the index is on (`user_profiles.username`, even
 * for the NOCASE expression), read from the schema rather than restated.
 */
function isHandleIndexViolation(error: unknown): boolean {
  const column = `${getTableName(userProfiles)}.${userProfiles.username.name}`;
  return (
    error instanceof Error &&
    error.message.includes(`UNIQUE constraint failed: ${column}`)
  );
}

/**
The runner's current handle, and the reason a moderator's rename left, if one did.
*/
async function profileOf(
  db: Db,
  userId: string,
): Promise<
  | {
      username: string | null;
      usernameResetReason: string | null;
      timeZone: string | null;
    }
  | undefined
> {
  const [row] = await db
    .select({
      username: userProfiles.username,
      usernameResetReason: userProfiles.usernameResetReason,
      timeZone: userProfiles.timeZone,
    })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return row;
}

/**
 * **D-56 as SQL**: nobody but `userId` ever gave `handle` up, and no
 * moderator locked it. Every write in the claim's batch carries it, so a
 * handle retired between the read that decided and the batch that writes
 * is refused by the database, not by a read that is already stale.
 */
function notRetiredByAnother(userId: string, handle: string): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM ${usernameHistory} WHERE ${usernameHistory.username} = ${handle} AND (${usernameHistory.userId} <> ${userId} OR ${usernameHistory.lockedAt} IS NOT NULL))`;
}

/**
 * The rename cap (SA-L02, owner 2026-11-15): a runner retires at most
 * `RENAME_CAP` handles of their own choosing in any `RENAME_WINDOW_S`.
 * D-56 keeps each one for good, so without a bound one account could take
 * any number out of circulation. Counted from `username_history` itself
 * (`username_history_user`), no table of its own: a moderator's lock is
 * not the runner's choice and does not count, and taking back `typed`
 * deletes its row, so switching between two handles retires nothing new.
 *
 * Read against the runner's profile row, whose handle is the one this
 * claim retires: the batch writes that row into the history before it
 * moves the handle, and it is not one the cap has spent yet.
 */
export const RENAME_WINDOW_S = RENAME_WINDOW_DAYS * 24 * 60 * 60;

/**
 * The history rows the cap counts against `typed`: the runner's own, not
 * a moderator's lock, retired inside the window, neither `typed` nor the
 * handle held now. One predicate for the cap and for the day it lifts
 * (`renameStanding`), so the two cannot count differently. The held
 * handle is read as a subquery: inside the claim's update it is the row
 * being written, and with no profile it is NULL, so nothing counts.
 */
function countedRenames(userId: string, typed: string, now: number): SQL {
  return sql`${usernameHistory.userId} = ${userId} AND ${usernameHistory.lockedAt} IS NULL AND ${usernameHistory.retiredAt} > ${now - RENAME_WINDOW_S} AND ${usernameHistory.username} <> ${typed} AND ${usernameHistory.username} <> (SELECT ${userProfiles.username} FROM ${userProfiles} WHERE ${userProfiles.userId} = ${userId})`;
}

function withinRenameCap(userId: string, typed: string, now: number): SQL {
  return sql`(SELECT count(*) FROM ${usernameHistory} WHERE ${countedRenames(userId, typed, now)}) < ${RENAME_CAP}`;
}

interface RenameStanding {
  readonly within: boolean;
  readonly allowedAt: number;
  readonly viewer: ViewerZone;
}

/**
 * Where claiming `typed` now stands against the cap, read before the
 * batch so a refusal can say why; the batch asks the same in SQL, so
 * parallel claims cannot pass it together.
 *
 * `allowedAt` is when the next change is (R60, #820): the
 * `RENAME_CAP`-th newest counted rename leaves the window
 * `RENAME_WINDOW_S` after it was retired, and from then on fewer than the
 * cap remain. With fewer than the cap counted, or no profile row (one
 * deleted mid-claim), it is now. `viewer` is the runner's own clock, read
 * from the same row, for the day the refusal names.
 */
async function renameStanding(
  db: Db,
  userId: string,
  typed: string,
  now: number,
): Promise<RenameStanding> {
  const [row] = await db
    .select({
      within: sql<number>`${withinRenameCap(userId, typed, now)}`,
      allowedAt: sql<
        number | null
      >`(SELECT ${usernameHistory.retiredAt} FROM ${usernameHistory} WHERE ${countedRenames(userId, typed, now)} ORDER BY ${usernameHistory.retiredAt} DESC LIMIT 1 OFFSET ${RENAME_CAP - 1}) + ${RENAME_WINDOW_S}`,
      timeZone: userProfiles.timeZone,
    })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  return {
    within: row?.within === 1,
    allowedAt: row?.allowedAt ?? now,
    viewer: homeZoneOf(row?.timeZone),
  };
}

/**
 * Keeps the handle the runner holds *at the moment the batch runs* in the
 * history — read by the statement, not passed in, so two changes racing
 * each other each retire what they actually replace. Nothing when there is
 * no handle yet, when it already is `typed` (a repeat of the same change),
 * or when D-56 refuses `typed` — the claim below writes nothing then
 * either.
 */
function retireCurrent(
  db: Db,
  claim: Readonly<{ userId: string; typed: string; at: number; asShown: SQL }>,
) {
  const { userId, typed, at } = claim;
  // batch-unguarded -- it retires nothing only where the claim beside it is
  // refused on the same conditions, or there is no handle to retire
  return db
    .insert(usernameHistory)
    .select(
      sql`SELECT ${userProfiles.username}, ${userProfiles.userId}, ${at}, NULL FROM ${userProfiles} WHERE ${userProfiles.userId} = ${userId} AND ${userProfiles.username} <> ${typed} AND ${notRetiredByAnother(userId, typed)} AND ${withinRenameCap(userId, typed, at)} AND ${claim.asShown}`,
    );
}

/**
 * What a claim's page showed (#1408): the handle the runner held there,
 * or `undefined` for none (a first pick). A claim that carries it is
 * refused once the runner holds another, so a late duplicate of a claim
 * from an older tab takes nothing back. Internal callers that hold the
 * claim to nothing leave it out.
 */
export interface HandleShown {
  readonly shown: string | undefined;
  /**
   * The press's key (law 8b), kept only with a claim that landed: a
   * duplicate of it is answered as claimed and writes nothing, even after
   * the runner went back to the handle it was pressed from (#1408).
   */
  readonly key?: string | undefined;
}

/**
 * Whether this press was answered already: its key is kept.
 */
async function isAnswered(
  db: PrimaryCoreDb,
  press: ReturnType<typeof pressOf>,
): Promise<boolean> {
  return press !== undefined && (await keyedTarget(db, press)) !== undefined;
}

/**
 * The press's key for the claim's batch, only where the claim landed,
 * and guarded: a twin of this press that keyed it first leaves this one
 * writing nothing. Nothing for a claim with no key.
 */
function claimKeyed(
  db: PrimaryCoreDb,
  press: ReturnType<typeof pressOf>,
  holdsTyped: SQL | undefined,
) {
  if (press === undefined) return [] as const;
  return guarded(
    db,
    keyRow(db, {
      ...press,
      targetId: "",
      while: sql`exists (select 1 from ${userProfiles} where ${holdsTyped})`,
    }),
    "handle-claim-press",
  );
}

/**
 * The claim's press, for its key row, or none for a claim with no key.
 */
function pressOf(userId: string, held: HandleShown | undefined) {
  return held?.key === undefined
    ? undefined
    : ({ userId, kind: "handle_claim", key: held.key } as const);
}

/**
 * The profile as the claim's page showed it, read where the batch runs,
 * so a handle that moved while the screen was asked is not retired or
 * replaced. Every profile when nothing was shown to hold to.
 */
function handleAsShown(held: HandleShown | undefined): SQL {
  if (held === undefined) return sql`1`;
  return held.shown === undefined
    ? sql`${userProfiles.username} IS NULL`
    : sql`${userProfiles.username} = ${held.shown}`;
}

/**
 * The profile row, made bare if O0 is the first write — a row of defaults
 * reads exactly as no row does, so making it for a claim D-56 then
 * refuses changes nothing a runner can see.
 */
function ensureProfile(db: Db, userId: string) {
  // batch-unguarded -- a profile already there is the row this makes, and
  // what follows needs only that one exists
  return db.insert(userProfiles).values({ userId }).onConflictDoNothing();
}

/**
 * Refuses a press from a page that showed another handle than the one
 * held now (#1408). No `held` is a claim held to nothing.
 */
function refuseIfMoved(
  held: HandleShown | undefined,
  profile: Readonly<{ username: string | null }> | undefined,
): void {
  if (held !== undefined && (profile?.username ?? undefined) !== held.shown) {
    throw changedSinceLoaded();
  }
}

/**
 * What a claim answers before it costs a screening call or a rename:
 * saving the handle already held keeps it, and a press from a page that
 * showed another handle than the one held now is refused (#1408).
 */
async function settledFirst(
  db: PrimaryCoreDb,
  claim: Readonly<{
    userId: string;
    typed: string;
    held: HandleShown | undefined;
  }>,
  profile: Readonly<{ username: string | null }> | undefined,
): Promise<HandleClaim | undefined> {
  const { userId, typed, held } = claim;
  if (await isAnswered(db, pressOf(userId, held))) {
    // A press already answered: claimed then, whatever is held now.
    return { kind: "claimed", username: typed };
  }
  if (profile?.username === typed) {
    // Saving the handle you hold is a choice to keep it — on O0's re-pick,
    // the placeholder itself — so an owed re-pick is settled here too, or
    // the next load sends the runner straight back to O0. A retry of a
    // claim that landed is this too.
    await keepPlaceholder(db, userId, typed);
    return { kind: "claimed", username: typed };
  }
  refuseIfMoved(held, profile);
  return undefined;
}

/**
 * Claims `typed` as this runner's handle — at O0, or from Settings ›
 * Username. `typed` is already parsed by `usernameSchema` (the server
 * function's validator), so it is the stored form.
 *
 * A reserved handle reads as taken with **no suggestion** (D-57): a
 * suggestion beside it would tell a prober which names are on the list.
 * So does one on the word list, and one `screen` (OpenAI's moderation)
 * flags — asked only once the handle has passed the list and the
 * runner's hour of claims (`HANDLE_CLAIMS_PER_HOUR`) has room, and taken as
 * clear when it cannot answer (`./handle-screen.ts`). What it said is
 * stored beside the handle (`username_screen`), so a handle it could not
 * answer for is asked about again by the hourly re-ask
 * (`./handle-rescreen.ts`). A claim also settles a moderator's owed
 * re-pick: the reason O0 quotes is cleared with it.
 *
 * **One batch** (CLAUDE.md "default to one batch"): the old handle kept in
 * the history, the new handle, and the runner's own history row for it
 * removed (taking an old handle back) land together or not at all, and a
 * read of the row closes it. The read that decides happens before it; the
 * batch re-checks D-56 itself, and the unique index settles a race with a
 * runner claiming the same handle now. Either reads as taken.
 *
 * Claiming the handle you already have is a success that writes no new
 * handle — including a second submit of a change that has already landed
 * — and settles a moderator's owed re-pick, as Keep does.
 */
export async function claimUsername(
  db: PrimaryCoreDb,
  userId: string,
  typed: string,
  screen: ScreenHandle,
  purge: PurgeTags,
  held?: HandleShown,
): Promise<HandleClaim> {
  const refused: HandleClaim = {
    kind: "taken",
    username: typed,
    suggestion: undefined,
  };
  if (isReservedHandle(typed)) return refused;
  const profile = await profileOf(db, userId);
  const settled = await settledFirst(db, { userId, typed, held }, profile);
  if (settled !== undefined) return settled;
  // A moderator's placeholder is only theirs to give (SA-L12): refused as
  // a reserved handle is, before it costs a screening call. Keeping the
  // one you were given is the branch above.
  if (isPlaceholderHandle(typed)) return refused;
  // Every claim that would reach the screen is counted, refused or not.
  const claim = await claimLimit(db, "handle-runner", userId);
  if (!claim.isAllowed) {
    return {
      kind: "busy",
      until: claim.until,
      viewer: homeZoneOf(profile?.timeZone),
    };
  }
  const verdict = await screen(claim.receipt, typed);
  if (verdict === "flagged") return refused;
  const taken = async (): Promise<HandleClaim> => ({
    kind: "taken",
    username: typed,
    suggestion: await suggestionFor(db, userId, typed),
  });
  if (await isHeldByAnother(db, userId, typed)) return taken();
  const now = nowSeconds();
  // A first handle retires nothing, so only a change is capped.
  const isAChange = profile?.username != undefined;
  const tooOften = ({ allowedAt, viewer }: RenameStanding): HandleClaim => ({
    kind: "too_often",
    until: allowedAt,
    viewer,
  });
  if (isAChange) {
    const standing = await renameStanding(db, userId, typed, now);
    if (!standing.within) return tooOften(standing);
  }

  // The runner's own history row goes only where the claim below landed:
  // the update has run by then, so the profile holds `typed` as written.
  const takenBack = and(ownUnlocked(userId, typed), stillHolds(userId, typed));
  // The handle is set only where D-56 and the rename cap still allow it; a
  // refusal writes nothing, and the read at the end of the batch notices.
  const asShown = handleAsShown(held);
  const mayTake = and(
    eq(userProfiles.userId, userId),
    notRetiredByAnother(userId, typed),
    or(isNull(userProfiles.username), withinRenameCap(userId, typed, now)),
    asShown,
  );
  const holdsTyped = and(eq(userProfiles.userId, userId), sameHandle(typed));
  const press = pressOf(userId, held);
  /**
   * The batch refused the claim: someone gave this handle up after the
   * read above said it was free, a parallel change used the runner's last
   * rename, or the handle the page showed moved while the screen was asked
   * (#1408), which is no answer about `typed` and so is refused.
   */
  const refusal = async (): Promise<HandleClaim> => {
    refuseIfMoved(held, await profileOf(db, userId));
    const standing = await renameStanding(db, userId, typed, now);
    return standing.within ? await taken() : tooOften(standing);
  };
  try {
    const ran = await runGuarded(db, [
      retireCurrent(db, { userId, typed, at: now, asShown }),
      ensureProfile(db, userId),
      // The verdict beside the handle it is about, so the two cannot
      // disagree; and a moderator's re-pick, if one was owed, is done.
      // batch-unguarded -- the claim, set only where D-56 and the rename cap
      // still allow it: on a refusal `retireCurrent` before it wrote nothing
      // either (the same conditions), the history delete after it is held to
      // the claim having landed (`stillHolds`), and the read after them
      // notices. Each statement carries its own hold, so nothing has to fail
      db
        .update(userProfiles)
        .set({
          username: typed,
          usernameScreen: verdict,
          usernameScreenedAt: now,
          usernameResetReason: CLEARED,
        })
        .where(mayTake),
      // batch-unguarded -- only a runner taking back a handle from their own
      // history has a row here, and it goes only where the claim before it
      // landed (`stillHolds`)
      db.delete(usernameHistory).where(takenBack),
      holdersNow(db, holdsTyped),
      ...claimKeyed(db, press, holdsTyped),
    ]);
    if (ran.ok && ran.results[4].length > 0) {
      purge(profileCacheTags(userId, typed));
      return { kind: "claimed", username: typed };
    }
    // A miss is the key's: its twin's answer stands, or the claim did not
    // land and so the key was not written.
    return (await isAnswered(db, press))
      ? { kind: "claimed", username: typed }
      : await refusal();
  } catch (error: unknown) {
    if (isHandleIndexViolation(error)) return taken();
    throw error;
  }
}

/**
 * What a moderator's rename came to: the new handle, no runner, or a
 * handle nobody may take (reserved, held, given up, or locked) — the
 * placeholder is random, so the operator presses Rename again.
 */
export type ForcedRename =
  | { readonly kind: "renamed"; readonly username: string }
  | { readonly kind: "not_found" }
  | { readonly kind: "taken" }
  /**
   * The handle changed between the read that decided and the batch (a
   * racing rename, or the runner's own new pick), so nothing was written
   * (R-121). `username` is the handle as it is now, which the Desk names
   * (round 38 #60).
   */
  | { readonly kind: "moved"; readonly username: string };

export interface ForceRenameRequest {
  readonly userId: string;
  /**
   * The handle the moderator was shown, or `undefined` when the page
   * showed the runner with none (#1406). A runner whose handle is another
   * now is renamed nothing, and the answer is `moved`: a handle shown is
   * locked where it sits in their own history, and a runner shown with
   * none who has picked one since keeps it, since no moderator saw it.
   */
  readonly shown: string | undefined;
  /**
  The new handle, as drawn or typed; parsed here like any other.
  */
  readonly typed: string;
  /**
  Why, from the fixed list — O0's "USERNAME CHANGED BY A MODERATOR" quotes it.
  */
  readonly reason: string;
  /**
   * The caller's record of it (safety's audit row), given the handle that
   * was taken away and the condition the rename still happens on (R-121),
   * so it lands in the same batch as the rename, and only if it does.
   */
  readonly recordedAs: (
    previous: string,
    onlyIf: SQL,
    /**
    The handle the runner holds now, for a lock of `previous` that renamed nothing.
    */
    current?: string,
  ) => BatchItem<"sqlite">;
  /**
   * Anything else the rename settles, in its batch — the Desk's review
   * row when the rename answers a flagged handle (D-97). It is given the
   * same condition as the audit row, so a rename that did not happen
   * settles nothing.
   */
  readonly also?: ((onlyIf: SQL) => readonly BatchItem<"sqlite">[]) | undefined;
  /**
   * The caller's own condition, which every write of the rename holds to
   * as it holds to the runner still holding the handle: the Desk's review
   * row still open as shown, when the rename answers a flagged handle. A
   * rename it stops writes nothing, and answers `moved` with the handle
   * the runner still holds, the one shown.
   */
  readonly while?: SQL | undefined;
}

/**
 * The profile still holds `previous` when the batch reaches the statement
 * (R-121). An exact match, not NOCASE: `previous` was read from this very
 * column, so it is the stored spelling, and the row is found by its key.
 */
function stillHolds(userId: string, previous: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${userProfiles} WHERE ${userProfiles.userId} = ${userId} AND ${userProfiles.username} = ${previous})`;
}

/**
 * What every write of a rename holds to: the runner still holding
 * `previous`, and the caller's own condition when it gives one.
 */
function heldWhile(
  userId: string,
  previous: string,
  also: SQL | undefined,
): SQL {
  return also === undefined
    ? stillHolds(userId, previous)
    : sql`${stillHolds(userId, previous)} AND ${also}`;
}

/**
 * The runner's own history row for `handle`, unless a moderator locked it.
 */
function ownUnlocked(userId: string, handle: string) {
  const own = and(
    eq(usernameHistory.username, handle),
    eq(usernameHistory.userId, userId),
  );
  return and(own, isNull(usernameHistory.lockedAt));
}

/**
 * Locks a handle the runner gave up themselves, so neither they nor anyone
 * may take it, takes the follow rows that open with it off the other
 * runners' bells, and writes the caller's record of the lock, in one
 * batch. Nothing when it is not in their own history, unlocked, or when
 * the caller's own condition (`while`) no longer holds as it lands.
 */
async function lockOwnHistoryHandle(
  db: Db,
  request: Pick<ForceRenameRequest, "userId" | "recordedAs" | "while">,
  handles: { readonly shown: string; readonly current: string },
): Promise<void> {
  const { userId } = request;
  const unlocked = and(ownUnlocked(userId, handles.shown), request.while);
  const stillTheirs = sql`exists (select 1 from ${usernameHistory} where ${unlocked})`;
  const rowsOpening = followRowsOpeningWith(db, userId, handles.shown);
  await db.batch([
    request.recordedAs(handles.shown, stillTheirs, handles.current),
    // batch-unguarded -- another runner's bell holds such a row only if they
    // were followed under this handle; held to the handle still being theirs to
    // lock (`stillTheirs`), as the record before it is
    db.delete(notifications).where(and(rowsOpening, stillTheirs)),
    // batch-unguarded -- last in its batch: a handle not in their own history,
    // unlocked, locks nothing, and the record and the bell rows before it asked
    // the same thing (`stillTheirs`)
    db.update(usernameHistory).set({ lockedAt: nowSeconds() }).where(unlocked),
  ]);
}

/**
 * A moderator's force-rename (task 128, round 27 #16), under the same
 * rules as `claimUsername`: the new handle is parsed by `usernameSchema`,
 * refused if reserved (D-57), held, or given up by anyone (D-56). The old
 * handle goes into the history **locked**, so nobody may take it — the
 * runner who held it included — and the re-pick is owed.
 *
 * One batch with the caller's audit row. The read decides; the unique
 * index settles a race with a runner claiming the same handle now.
 *
 * **A race with another rename is settled in the database too** (R-121).
 * Two moderators, or one double submit, read the same `previous`. Keyed on
 * the user id alone, both batches wrote, and the later silently replaced
 * the first rename: its placeholder went into nobody's history, and the
 * audit said two renames happened. So every write carries "the profile
 * still holds `previous`". The history row, the clean-up, the audit row
 * and whatever the caller settles with it (`also`) test it; the profile
 * update is keyed on it and runs last. A rename that lost writes nothing
 * and answers `moved`, never `renamed`, so the Desk does not report a
 * rename that did not happen.
 */
export async function forceRename(
  db: PrimaryCoreDb,
  request: ForceRenameRequest,
  purge: PurgeTags = purgePublicPages(new Uncounted("operator")),
): Promise<ForcedRename> {
  const { userId, reason } = request;
  const profile = await profileOf(db, userId);
  const previous = profile?.username ?? undefined;
  if (previous === undefined) return { kind: "not_found" };
  if (request.shown !== previous) {
    if (request.shown !== undefined) {
      await lockOwnHistoryHandle(db, request, {
        shown: request.shown,
        current: previous,
      });
    }
    return { kind: "moved", username: previous };
  }
  const parsed = usernameSchema().safeParse(request.typed);
  if (!parsed.success) return { kind: "taken" };
  const username = parsed.data;
  if (username === previous || !(await isFreeFor(db, userId, username))) {
    return { kind: "taken" };
  }
  const now = nowSeconds();
  const held = heldWhile(userId, previous, request.while);
  const ownUnlockedWhile = and(ownUnlocked(userId, username), held);
  const ringsNaming = and(followRowsNaming(db, userId, previous), held);
  const holdingPrevious = and(
    eq(userProfiles.userId, userId),
    eq(userProfiles.username, previous),
    request.while,
  );
  try {
    await db.batch([
      // batch-unguarded -- it locks nothing only when the runner no longer
      // holds `previous`, and every statement after it is held to `held`
      db
        .insert(usernameHistory)
        .select(
          sql`SELECT ${previous}, ${userId}, ${now}, ${now} WHERE ${held}`,
        )
        .onConflictDoUpdate({
          target: usernameHistory.username,
          set: { lockedAt: now },
        }),
      // batch-unguarded -- only a runner whose own unlocked history holds the
      // new handle has a row here, and it goes only while they still hold the
      // old one (`held`)
      db.delete(usernameHistory).where(ownUnlockedWhile),
      request.recordedAs(previous, held),
      // The follow rows on others' bells that name the handle taken away.
      // batch-unguarded -- no bell names a handle nobody was followed under;
      // held to the runner still holding the old handle (`held`), as every
      // statement before the rename is
      db.delete(notifications).where(ringsNaming),
      ...(request.also?.(held) ?? []),
      // Last, so every statement above reads the handle before it changes.
      // batch-unguarded -- the rename itself, last: a handle that moved since
      // the read is not replaced (R-121), every statement before it is held to
      // the same `held`, and the read after the batch answers `moved`
      db
        .update(userProfiles)
        // The placeholder is ours, not the runner's words: nothing for the
        // re-ask to ask about.
        .set({
          username,
          usernameResetReason: reason,
          usernameScreen: CLEARED,
          usernameScreenedAt: CLEARED,
        })
        .where(holdingPrevious),
    ]);
  } catch (error: unknown) {
    if (isHandleIndexViolation(error)) return { kind: "taken" };
    throw error;
  }
  // The batch cannot say whether its guarded writes ran, so the profile
  // does: holding the new handle means this rename landed. A profile with
  // no handle left has none to take away, like no profile at all.
  const after = await profileOf(db, userId);
  const current = after?.username ?? undefined;
  if (current === undefined) return { kind: "not_found" };
  if (current !== username) return { kind: "moved", username: current };
  purge(profileCacheTags(userId, username));
  return { kind: "renamed", username };
}

/**
 * Who a handle names, for `/@handle` (129 renders it; FEED-10).
 *
 * - `current` — the runner who holds it now;
 * - `changed` — a handle someone gave up: *"This runner changed their
 *   name."*, and never a redirect, because a redirect would link the old
 *   handle to the new one (round 26 #7);
 * - `gone` — a handle whose runner's account was deleted (ACC-9): *"This
 *   runner isn't here."* (decision D-82), which says neither that, nor a rename,
 *   nor a removal. Known by the profile being gone: the purge keeps the
 *   handle in the history and deletes the profile;
 * - `undefined` — nobody ever held it.
 */
export type HandleLookup =
  | { readonly kind: "current"; readonly userId: string }
  | { readonly kind: "changed" }
  | { readonly kind: "gone" };

export async function lookUpHandle(
  db: Db,
  typed: string,
): Promise<HandleLookup | undefined> {
  const parsed = usernameSchema().safeParse(typed);
  if (!parsed.success) return undefined;
  const handle = parsed.data;
  const [current, [retired]] = await db.batch([
    holdersNow(db, sameHandle(handle)),
    db
      .select({ profile: userProfiles.userId })
      .from(usernameHistory)
      .leftJoin(userProfiles, eq(userProfiles.userId, usernameHistory.userId))
      .where(eq(usernameHistory.username, handle))
      .limit(1),
  ]);
  const holder = current[0];
  if (holder !== undefined) return { kind: "current", userId: holder.userId };
  if (retired === undefined) return undefined;
  return retired.profile === null ? { kind: "gone" } : { kind: "changed" };
}

/**
 * This runner's handle, or `undefined` before O0. The one read the root
 * route makes to decide whether to send a runner to O0 first.
 */
export async function usernameOf(
  db: Db,
  userId: string,
): Promise<string | undefined> {
  const profile = await profileOf(db, userId);
  return profile?.username ?? undefined;
}

/**
 * What the root route needs to know about this visitor before any page:
 * signed out, signed in with no handle yet (O0 first), or signed in with
 * one. A signed-out visitor is never sent to O0 — the landing page is the
 * only thing they can see, and a redirect to a screen that needs a session
 * would be a loop.
 *
 * Several answers rather than a boolean because the browser remembers only
 * "has a handle" (`route-decisions`' `gateOnHandle`): a handle, once
 * claimed, is never cleared, while the others change the moment the runner
 * signs in, picks one, or keeps their account.
 *
 * **"leaving"** (ACC-9; round 27 #14) is a runner who asked to delete
 * their account and signed in again inside the week: every page sends them
 * to "Keep your account?" first, since logging in never cancels a
 * deletion silently. It outranks everything else about them.
 *
 * **"needs-terms"** (ACC-6) is a runner whose latest acceptance is below
 * the current published terms, or who has none — never anyone while no
 * terms are published (D-93): every page sends them to the terms prompt
 * first. After leaving, before O0 — a handle is claimed through a server
 * function, which refuses a runner who is behind. So "has-handle", the one
 * answer the browser remembers, also means the terms were current when it
 * was asked; a deploy that publishes newer ones makes that untrue, and the
 * first refusal it earns forgets the memo (`ui/terms-refusal`, D-96).
 *
 * **"renamed"** (ACC-12; round 27 #16) is a runner a moderator renamed
 * who has not yet picked again or kept the placeholder: the next load,
 * whatever the page, shows O0's "USERNAME CHANGED BY A MODERATOR" first,
 * once. After the terms, since Save is a claim; never remembered, since
 * Save or Keep ends it.
 */
export type HandleGate =
  | "signed-out"
  | "needs-handle"
  | "has-handle"
  | "leaving"
  | "needs-terms"
  | "renamed";

/**
 * The gate's answer, with whom it is about: the browser keys what it
 * remembers to that runner (`lib/browser/session-memo`), so a sign-in as someone
 * else in another tab is never answered from this one's memo.
 */
export type HandleGateAnswer =
  | { readonly gate: "signed-out"; readonly userId: undefined }
  | {
      readonly gate: Exclude<HandleGate, "signed-out">;
      readonly userId: string;
    };

export async function handleGate(
  db: Db,
  userId: string | undefined,
  currentTerms: number | undefined = currentTermsVersion(),
): Promise<HandleGateAnswer> {
  if (userId === undefined) return { gate: "signed-out", userId };
  const [isLeaving, terms, profile] = await Promise.all([
    hasRowWhere(
      db,
      accountDeletions,
      accountDeletions.userId,
      eq(accountDeletions.userId, userId),
    ),
    termsStanding(db, userId, currentTerms),
    profileOf(db, userId),
  ]);
  if (isLeaving) return { gate: "leaving", userId };
  if (terms.state === "behind") return { gate: "needs-terms", userId };
  if (profile?.usernameResetReason != undefined)
    return { gate: "renamed", userId };
  return {
    gate: profile?.username == undefined ? "needs-handle" : "has-handle",
    userId,
  };
}

/**
 * What O0's "USERNAME CHANGED BY A MODERATOR" says (round 27 #16): the
 * handle taken away, the placeholder the runner holds now, and why. The
 * handle taken away is the runner's latest locked history row — the one
 * a rename writes. `undefined` when no re-pick is owed.
 */
export interface RenameNotice {
  readonly previous: string;
  readonly current: string;
  readonly reason: string;
}

/**
The handles a moderator took from this runner.
*/
function lockedFrom(userId: string): SQL | undefined {
  return and(
    eq(usernameHistory.userId, userId),
    isNotNull(usernameHistory.lockedAt),
  );
}

export async function renameNoticeOf(
  db: Db,
  userId: string,
): Promise<RenameNotice | undefined> {
  const [[profile], [locked]] = await db.batch([
    db
      .select({
        current: userProfiles.username,
        reason: userProfiles.usernameResetReason,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId))
      .limit(1),
    db
      .select({ previous: usernameHistory.username })
      .from(usernameHistory)
      .where(lockedFrom(userId))
      .orderBy(desc(usernameHistory.lockedAt))
      .limit(1),
  ]);
  if (
    locked === undefined ||
    profile?.current == undefined ||
    profile.reason == undefined
  )
    return undefined;
  return {
    previous: locked.previous,
    current: profile.current,
    reason: profile.reason,
  };
}

/**
 * "Keep @runner_4821 for now": the re-pick is no longer owed, and the
 * placeholder stays. Settings › Username works as usual afterwards.
 */
export async function keepPlaceholder(
  db: Db,
  userId: string,
  shown: string,
): Promise<void> {
  // Held to the placeholder the page showed (#1408): each rename mints a
  // new one, so a late Keep after a second rename clears nothing, and the
  // runner still sees why. A Keep already done matches again and is done.
  const kept = await db
    .update(userProfiles)
    .set({ usernameResetReason: CLEARED })
    .where(
      and(eq(userProfiles.userId, userId), eq(userProfiles.username, shown)),
    )
    .returning({ one: sql<number>`1` });
  if (kept.length === 0) throw changedSinceLoaded();
}
