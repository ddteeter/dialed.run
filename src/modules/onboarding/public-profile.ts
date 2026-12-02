import { and, eq, sql } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../env";
import { userProfiles } from "../../db/schema-core";
import { profileCacheTags, type PurgeTags } from "../../lib/cache-tags";
import {
  SHARED_AUDIENCE,
  WORLD_AUDIENCE,
  writableAudienceOf,
} from "../../lib/contracts";
import type { WritableAudience } from "../../lib/contracts";
import { changedSinceLoaded } from "../../lib/seen-revision";
import { heldProfileWrite } from "./held-write";
import { sharingDefaultRule } from "./inputs";
import type { PublicProfilePress, SharingPress } from "./inputs";

/**
 * D-151's two profile switches and the one rule tying them to the sharing
 * default (round 41 #86b): `world` can be a runner's default only while
 * their profile is public, and turning the profile off takes a PUBLIC
 * default back to SHARED in the same statement.
 */

/**
 * What the PUBLIC PROFILE group shows after a switch: both switches, the
 * default they may have moved, and each one's revision for its next press
 * (design 321, #1403).
 */
export interface PublicProfileState {
  publicProfile: boolean;
  publicCloset: boolean;
  defaultAudience: WritableAudience;
  revisions: {
    publicProfile: number;
    publicCloset: number;
    defaultAudience: number;
  };
}

/**
 * Settings › Privacy's NEW RUNS save, **held to the revision the page
 * saw** (design 321, #1403): it lands only `WHERE
 * default_audience_revision = <seen>` and bumps it, so a late duplicate of
 * an older save cannot move the default back. A SHARED or PRIVATE default
 * is an upsert (nothing at signup makes the row, and with none the
 * revision is 0, so only a save that saw 0 makes it). A PUBLIC one is an
 * `UPDATE … WHERE public_profile = 1` too, so the check and the write are
 * one statement on the primary: a profile turned off in another tab
 * between a read and a write cannot leave a PUBLIC default behind.
 *
 * A save that wrote nothing answers as it stands: the default already
 * what it asked is a save that landed; a PUBLIC one with the profile off
 * is refused with `sharingDefaultRule`'s message on the field; anything
 * else changed since the page loaded.
 */
export async function saveSharing(
  db: PrimaryCoreDb,
  userId: string,
  { defaultAudience, seenRevision }: SharingPress,
): Promise<{ revision: number }> {
  const revision = userProfiles.defaultAudienceRevision;
  const set = {
    defaultAudience,
    defaultAudienceRevision: sql`${revision} + 1`,
  };
  const [written] =
    defaultAudience === WORLD_AUDIENCE
      ? await db
          .update(userProfiles)
          .set(set)
          .where(
            and(
              eq(userProfiles.userId, userId),
              eq(userProfiles.publicProfile, true),
              eq(revision, seenRevision),
            ),
          )
          .returning({ revision })
      : await heldProfileWrite(
          db,
          {
            userId,
            seen: seenRevision,
            revision,
            fresh: { defaultAudience, defaultAudienceRevision: 1 },
            set,
          },
          { revision },
        );
  if (written !== undefined) return written;
  const stored = await privacyRow(db, userId);
  if (stored.defaultAudience === defaultAudience) {
    return { revision: stored.revisions.defaultAudience };
  }
  sharingDefaultRule.parse({
    defaultAudience,
    publicProfile: stored.publicProfile,
  });
  throw changedSinceLoaded();
}

/**
 * One switch of the PUBLIC PROFILE group, saved as it is switched, **held
 * to that switch's revision as the page saw it** (design 321, #1403): a
 * late "on" after the runner switched the profile off writes nothing, so
 * `/@handle` stays private.
 *
 * An upsert for `saveCalibration`'s reason (nothing at signup creates the
 * row; with none, every revision is 0), whose `set` names only the switch
 * it was handed and its revision: "Show my closet" keeps its value while
 * the profile is off. Turning the profile off also moves a PUBLIC default
 * to SHARED, and bumps the default's revision with it, in the same
 * statement; kits already PUBLIC stay public, since an entry's audience is
 * its own.
 *
 * A press that wrote nothing is refused, unless its switch already says
 * what it asked (a retry of a press that landed).
 */
export async function setPublicProfile(
  db: PrimaryCoreDb,
  userId: string,
  press: PublicProfilePress,
  purge: PurgeTags,
): Promise<PublicProfileState> {
  const { name, isOn, revision } = switchOf(press);
  const [row] = await heldProfileWrite(
    db,
    {
      userId,
      seen: press.seenRevision,
      revision,
      fresh: { [name]: isOn, [REVISION_OF[name]]: 1 },
      set: setOf(name, isOn),
    },
    PRIVACY_COLUMNS,
  );
  if (row === undefined) {
    const stored = await privacyRow(db, userId);
    if (stored[name] === isOn) return stored;
    throw changedSinceLoaded();
  }
  // Design 163: either switch changes what `/@handle` shows — off takes
  // the profile or the rotation back, on replaces the not-public page
  // cached at the handle's path — so the edge is told either way.
  purge(profileCacheTags(userId, row.username));
  return stateOf(row);
}

type SwitchName = "publicProfile" | "publicCloset";

const REVISION_OF = {
  publicProfile: "publicProfileRevision",
  publicCloset: "publicClosetRevision",
} as const satisfies Record<SwitchName, keyof typeof userProfiles.$inferSelect>;

/**
Which switch a press is of, what it asks, and that switch's revision column.
*/
function switchOf(press: PublicProfilePress) {
  const name: SwitchName =
    "publicProfile" in press ? "publicProfile" : "publicCloset";
  const isOn =
    "publicProfile" in press ? press.publicProfile : press.publicCloset;
  return { name, isOn, revision: userProfiles[REVISION_OF[name]] };
}

/**
 * What a switch writes over an existing row: its value, and its revision
 * bumped. Off also takes a PUBLIC default back to SHARED, bumping the
 * default's revision when it moves it: a PUBLIC default with no public
 * profile is the state D-151 rules out.
 */
function setOf(name: SwitchName, isOn: boolean) {
  const revision = REVISION_OF[name];
  const own = { [name]: isOn, [revision]: sql`${userProfiles[revision]} + 1` };
  if (name === "publicCloset" || isOn) return own;
  const onWorld = sql`${userProfiles.defaultAudience} = ${WORLD_AUDIENCE}`;
  return {
    ...own,
    defaultAudience: sql`CASE WHEN ${onWorld} THEN ${SHARED_AUDIENCE} ELSE ${userProfiles.defaultAudience} END`,
    defaultAudienceRevision: sql`${userProfiles.defaultAudienceRevision} + CASE WHEN ${onWorld} THEN 1 ELSE 0 END`,
  };
}

const PRIVACY_COLUMNS = {
  publicProfile: userProfiles.publicProfile,
  publicCloset: userProfiles.publicCloset,
  defaultAudience: userProfiles.defaultAudience,
  username: userProfiles.username,
  publicProfileRevision: userProfiles.publicProfileRevision,
  publicClosetRevision: userProfiles.publicClosetRevision,
  defaultAudienceRevision: userProfiles.defaultAudienceRevision,
};

type PrivacyColumns = {
  [K in keyof typeof PRIVACY_COLUMNS]: (typeof userProfiles.$inferSelect)[K];
};

function stateOf(row: Omit<PrivacyColumns, "username">): PublicProfileState {
  return {
    publicProfile: row.publicProfile,
    publicCloset: row.publicCloset,
    defaultAudience: writableAudienceOf(row.defaultAudience),
    revisions: {
      publicProfile: row.publicProfileRevision,
      publicCloset: row.publicClosetRevision,
      defaultAudience: row.defaultAudienceRevision,
    },
  };
}

/**
 * The group as stored, for a press that wrote nothing: the columns'
 * defaults, every revision 0, with no row.
 */
async function privacyRow(
  db: PrimaryCoreDb,
  userId: string,
): Promise<PublicProfileState> {
  const [row] = await db
    .select(PRIVACY_COLUMNS)
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return stateOf(
    row ?? {
      publicProfile: false,
      publicCloset: false,
      defaultAudience: SHARED_AUDIENCE,
      publicProfileRevision: 0,
      publicClosetRevision: 0,
      defaultAudienceRevision: 0,
    },
  );
}
