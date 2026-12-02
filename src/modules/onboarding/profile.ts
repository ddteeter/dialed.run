import { eq, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { userProfiles } from "../../db/schema-core";
import {
  defaultUnits,
  SHARED_AUDIENCE,
  writableAudienceOf,
} from "../../lib/contracts";
import { isFirstPartyRequest } from "../../lib/fetch-site";
import { orSqlNull } from "../../lib/sql/sql-null";
import type { Place } from "../../lib/contracts/city-lookup";
import type {
  Calibration,
  Preferences,
  SharingChoice,
  UnitsChoice,
} from "./inputs";
import { placeNameOf } from "./place";
import type { PlaceStamps } from "./place-stamp";
import { fillZoneInBackground, type SaveZoneDeps } from "./time-zone";

/**
 * O1's write, and the first thing in the app to create a `user_profiles`
 * row at all.
 *
 * **An upsert, not an update.** Nothing else writes this table — auth does
 * not touch it at signup — so a runner reaching O1 has no row, and an
 * `UPDATE` would silently affect nothing and leave them uncalibrated with
 * no error to show for it.
 *
 * The `set` clause names only the calibrated columns on purpose:
 * `username`, `default_audience` and `onboarding_complete` are other
 * people's business, and recalibrating from settings must not reset them.
 *
 * **The place goes through `placeWrite`, the one writer of it** (FEED-5),
 * in the same batch as the rest: one answer, so it lands whole or not at
 * all. Its zone is not waited for (design 142): the place is saved with
 * no zone, and the lookup runs after, in the background. A calibration
 * that answered no place has nothing for it to write, asks for no zone,
 * and the stored place and zone are left alone.
 */
export async function saveCalibration(
  db: DrizzleD1Database,
  userId: string,
  input: Calibration,
  zones: SaveZoneDeps,
): Promise<void> {
  const calibrated = {
    thermalLevel: input.thermalLevel,
    tempUnit: input.tempUnit,
    distanceUnit: input.distanceUnit,
  };
  const calibration = db
    .insert(userProfiles)
    .values({ userId, ...calibrated })
    .onConflictDoUpdate({ target: userProfiles.userId, set: calibrated });
  if (!hasPlace(input)) {
    await calibration;
    return;
  }
  await db.batch([calibration, placeWrite(db, userId, placeColumns(input))]);
  fillZoneInBackground(db, userId, input, zones);
}

/**
 * Your conditions' Use this: a place the runner found and confirmed,
 * written through `placeWrite`, its zone filled in after the answer
 * (design 142).
 *
 * Answers with what it saved, so the screen shows the stored place rather
 * than its own copy of what it sent.
 */
export async function savePlace<TPlace extends StoredPlace>(
  db: DrizzleD1Database,
  userId: string,
  place: TPlace,
  zones: SaveZoneDeps,
): Promise<TPlace> {
  await placeWrite(db, userId, placeColumns(place));
  fillZoneInBackground(db, userId, place, zones);
  return place;
}

/**
 * What the two server functions hand the place writers: the stamp check,
 * and the zone fill that follows a write.
 */
export interface FoundPlaceDeps {
  readonly verifyStamp: PlaceStamps["verifyStamp"];
  readonly zones: SaveZoneDeps;
}

/**
 * A place that does not carry Find's stamp for it. Use this shows its
 * failure band.
 */
export class UnstampedPlaceError extends Error {
  constructor() {
    super("the place does not carry Find's stamp");
    this.name = "UnstampedPlaceError";
  }
}

/**
 * The place a found label names, as stored: `placeNameOf` of the
 * provider's address, at its coordinates, once Find's stamp is checked.
 */
async function stampedPlace(
  place: Readonly<{ cityLabel: string; lat: number; lng: number }>,
  stamp: string | undefined,
  verifyStamp: FoundPlaceDeps["verifyStamp"],
): Promise<StoredPlace> {
  const found = { address: place.cityLabel, lat: place.lat, lng: place.lng };
  if (stamp === undefined || !(await verifyStamp(found, stamp))) {
    throw new UnstampedPlaceError();
  }
  return {
    cityLabel: placeNameOf(place.cityLabel),
    lat: place.lat,
    lng: place.lng,
  };
}

/**
 * Your conditions' Use this, as the server function calls it: only a
 * place Find stamped is stored, under the name `placeNameOf` keeps.
 * Answers with what it stored.
 */
export async function saveFoundPlace(
  db: DrizzleD1Database,
  userId: string,
  place: Place,
  deps: FoundPlaceDeps,
): Promise<StoredPlace> {
  const stored = await stampedPlace(place, place.stamp, deps.verifyStamp);
  return savePlace(db, userId, stored, deps.zones);
}

/**
 * O1's write, as the server function calls it: a calibration with a
 * found city stores it only with Find's stamp, under the name
 * `placeNameOf` keeps. A calibration with no city is saved as it came
 * (coordinates alone, or nothing).
 */
export async function saveFoundCalibration(
  db: DrizzleD1Database,
  userId: string,
  input: Calibration,
  deps: FoundPlaceDeps,
): Promise<void> {
  const { cityLabel, lat, lng } = input;
  if (cityLabel === undefined || lat === undefined || lng === undefined) {
    await saveCalibration(db, userId, input, deps.zones);
    return;
  }
  const stored = await stampedPlace(
    { cityLabel, lat, lng },
    input.stamp,
    deps.verifyStamp,
  );
  await saveCalibration(db, userId, { ...input, ...stored }, deps.zones);
}

type PlaceParts = Pick<Calibration, "cityLabel" | "lat" | "lng">;

/**
What the place writer stores: a name, if one is left, and where it is.
*/
interface StoredPlace {
  readonly cityLabel: string | undefined;
  readonly lat: number;
  readonly lng: number;
}

/**
 * Whether any part of a place arrived. A recalibration that answered only
 * the thermal question leaves the stored place alone rather than erasing
 * it.
 */
function hasPlace({ cityLabel, lat, lng }: PlaceParts): boolean {
  return [cityLabel, lat, lng].some((part) => part !== undefined);
}

/**
 * What the place writer writes: the three columns `user_profiles` keeps a
 * place in, and a NULL zone (design 142).
 *
 * **Drizzle drops an `undefined` key from `set`**, so writing a new place
 * as `{ cityLabel, lat: undefined, lng: undefined }` left the *old*
 * coordinates under the new label: a runner who moved from Minneapolis to
 * a typed "Austin" kept Minneapolis's weather. So when any part of a place
 * arrives, the parts that did not are written as NULL (`orSqlNull`) — the
 * browser's location, say, arrives as coordinates with no label.
 *
 * **The zone follows the same rule, and that is what keeps it derived.**
 * Every place written clears the zone, which `fillZoneInBackground` then
 * fills for the new coordinates. A changed place can never keep the old
 * city's zone, and a lookup that fails or never runs leaves the NULL the
 * hourly fill re-drives.
 */
function placeColumns(place: PlaceParts) {
  const { cityLabel, lat, lng } = place;
  return {
    cityLabel: orSqlNull(cityLabel),
    lat: orSqlNull(lat),
    lng: orSqlNull(lng),
    timeZone: sql`NULL`,
  };
}

/**
 * **The one writer of the profile's place** (FEED-5, design 142): it
 * writes `placeColumns`, which clear the zone with the place, as a
 * statement not yet sent — `savePlace` awaits it, `saveCalibration` batches it. Not `async` on
 * purpose: an async function returning a drizzle builder would resolve it,
 * which runs it, and the batch would get a result instead of a statement.
 *
 * An upsert for `saveCalibration`'s reason — nothing else creates this
 * row — and its `set` names only the place, so a runner's calibration,
 * units and sharing default are untouched.
 */
function placeWrite(
  db: DrizzleD1Database,
  userId: string,
  columns: ReturnType<typeof placeColumns>,
) {
  return db
    .insert(userProfiles)
    .values({ userId, ...columns })
    .onConflictDoUpdate({ target: userProfiles.userId, set: columns });
}

/**
 * The flag that stops onboarding running twice.
 *
 * Set at P3 and nowhere earlier, so a runner who bails halfway keeps what
 * they answered and is offered the rest again. Recalibrating from settings
 * writes the calibration without touching this.
 *
 * Only the runner's own arrival sets it (SA-L03, design 230). P3's loader
 * makes the write, so on a server render `requestHeaders` are the page's
 * GET: a runner another site sent here is not finished by it
 * (`lib/fetch-site`), and `/` still offers the rest.
 */
export async function completeOnboarding(
  db: DrizzleD1Database,
  userId: string,
  requestHeaders: Headers,
): Promise<void> {
  if (!isFirstPartyRequest(requestHeaders)) return;
  await db
    .insert(userProfiles)
    .values({ userId, onboardingComplete: true })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: { onboardingComplete: true },
    });
}

/**
 * Whether this runner has finished onboarding.
 *
 * A missing row reads as *not complete*, which is the honest answer for an
 * account that has never reached O1 — and the common one, since the row is
 * created by O1 itself.
 */
// fallow-ignore-next-line code-duplication -- rhymes with feed/entries/share-default.ts's defaultAudienceFor: same select-by-userId-with-limit-1-then-??-default shape, but a different column with a different default (not-yet-onboarded vs public-by-default) that will evolve on its own product timeline
export async function hasOnboarded(
  db: DrizzleD1Database,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ complete: userProfiles.onboardingComplete })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return row?.complete ?? false;
}

/**
 * A settings sub-page's write: the units, or the sharing default.
 *
 * An upsert for the same reason `saveCalibration` is one — nothing else
 * creates this row — and it names only the columns it was handed, so
 * saving units cannot reset the sharing default, saving sharing cannot
 * reset units, and neither can reset a calibration. Each sub-page is its
 * own small form (round 22, item 20), and each writes a disjoint set.
 *
 * The input is whatever the sub-page's schema parsed (`unitsInput`,
 * `sharingInput`), so no field outside those two sets can reach it.
 */
export async function savePreferences(
  db: DrizzleD1Database,
  userId: string,
  input: UnitsChoice | SharingChoice,
): Promise<void> {
  await db
    .insert(userProfiles)
    .values({ userId, ...input })
    .onConflictDoUpdate({ target: userProfiles.userId, set: input });
}

/**
Everything the settings screen shows, including what it does not edit.
*/
export interface CurrentSettings extends Preferences {
  /**
   * Shown as a sentence, edited in O1. `undefined` for someone who reached
   * settings without ever answering the calibration question — possible,
   * because every step past O1 is skippable and O1 itself can be left by
   * the back button.
   */
  thermalLevel: number | undefined;
  /**
   * Settings › Sharing's "Count my runs in anonymous totals" (D-108 D).
   * On for a runner with no row, as the column's default is.
   */
  countInTotals: boolean;
  /**
   * Settings › Privacy's PUBLIC PROFILE switches (D-151, round 41 #86b),
   * off for a runner with no row, as the columns' defaults are.
   */
  publicProfile: boolean;
  publicCloset: boolean;
  /**
   * The handle the PUBLIC PROFILE lines name (`app.dialed.run/@{handle}`):
   * absent only for a runner who has not claimed one yet.
   */
  username: string | undefined;
  /**
   * Where the runner runs, as Settings › How you run starts on it (#1134):
   * the saved name, if there is one, and its coordinates. `undefined`
   * when there are no coordinates, since a name with nothing under it
   * gets no weather.
   */
  place: { label: string | undefined; lat: number; lng: number } | undefined;
  /**
   * Each Privacy control's revision as loaded (design 321, #1403): what
   * its first press sends as the state it saw. 0 with no row.
   */
  revisions: PrivacyRevisions;
}

/**
The revision of each of Privacy's saved choices.
*/
export interface PrivacyRevisions {
  countInTotals: number;
  publicProfile: number;
  publicCloset: number;
  defaultAudience: number;
}

/**
 * What settings reads, in one query.
 *
 * **Defaults are applied here, not in the component.** The columns are
 * nullable — a profile predates the question, or the row does not exist at
 * all — and a `<select>` cannot render "no answer" for a required choice.
 * `defaultUnits` is what the rest of the app already falls back to
 * (`feed/conditions/units.ts` does the same), so settings shows the same Fahrenheit
 * and miles a feed reader is already seeing rather than a blank the save
 * would then have to invent a value for.
 *
 * The default audience is read from `default_audience` (design 131,
 * PR B). It is `NOT NULL DEFAULT 'runners'`, so its only missing case is a
 * missing row, and shared there is the contract's "shared by default". A
 * stored `groups`, which nothing can write yet, reads as private
 * (`writableAudienceOf`).
 */
export async function currentSettings(
  db: DrizzleD1Database,
  userId: string,
): Promise<CurrentSettings> {
  // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; currentSettings reads one runner's settings row
  const [row] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return {
    thermalLevel: row?.thermalLevel ?? undefined,
    tempUnit: row?.tempUnit ?? defaultUnits.temp,
    distanceUnit: row?.distanceUnit ?? defaultUnits.distance,
    defaultAudience: writableAudienceOf(
      row?.defaultAudience ?? SHARED_AUDIENCE,
    ),
    countInTotals: row?.countInTotals ?? true,
    publicProfile: row?.publicProfile ?? false,
    publicCloset: row?.publicCloset ?? false,
    username: row?.username ?? undefined,
    place: savedPlace(row),
    revisions: revisionsOf(row),
  };
}

/**
 * Privacy's revisions from the row, or every one at 0 with no row, as the
 * columns' defaults say.
 */
function revisionsOf(
  row: typeof userProfiles.$inferSelect | undefined,
): PrivacyRevisions {
  return row === undefined
    ? {
        countInTotals: 0,
        publicProfile: 0,
        publicCloset: 0,
        defaultAudience: 0,
      }
    : {
        countInTotals: row.countInTotalsRevision,
        publicProfile: row.publicProfileRevision,
        publicCloset: row.publicClosetRevision,
        defaultAudience: row.defaultAudienceRevision,
      };
}

/**
The row's place, when it has coordinates to stand on.
*/
function savedPlace(
  row:
    | Pick<typeof userProfiles.$inferSelect, "cityLabel" | "lat" | "lng">
    | undefined,
): CurrentSettings["place"] {
  return row === undefined || row.lat === null || row.lng === null
    ? undefined
    : { label: row.cityLabel ?? undefined, lat: row.lat, lng: row.lng };
}

/**
 * Whether this visitor should be sent into onboarding.
 *
 * **A signed-out visitor never is.** `/` is the marketing page and the only
 * thing a logged-out reader can see; bouncing them to a screen that
 * requires a session would be a redirect loop dressed as a feature.
 *
 * **And it is asked on every visit, not once at signup**, which is the
 * whole point (R-52). Every step past O1 is skippable and a runner who
 * bails still has a working app — so bailing has to be *recoverable*, and
 * a one-shot redirect at account creation strands exactly the person the
 * skippable design invites. `onboarding_complete` flips only at P3, so
 * "came back to finish" and "never started" are the same question.
 */
export async function requiresOnboarding(
  db: DrizzleD1Database,
  userId: string | undefined,
): Promise<boolean> {
  return userId !== undefined && !(await hasOnboarded(db, userId));
}
