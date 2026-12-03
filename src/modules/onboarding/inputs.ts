import { z } from "zod";

import { ulidSchema } from "../../lib/ids";
import { seenRevisionSchema } from "../../lib/seen-revision";

import {
  distanceUnitSchema,
  GARMENT_BRAND_MAX,
  GARMENT_NAME_MAX,
  tempUnitSchema,
  thermalLevelSchema,
  withoutHiddenControls,
  writableAudienceSchema,
} from "../../lib/contracts";
import {
  placeStampSchema,
  profileLatitude,
  profileLongitude,
} from "../../lib/contracts/city-lookup";

/**
 * Next pressed with a city typed but never found (round 26 #12): the
 * field message says the two ways on. `calibrationInput` carries it, so
 * the server refuses an unconfirmed city as the form does.
 */
export const CITY_UNCONFIRMED = "Press Find, or clear the field to skip.";

/**
 * What O1 collects: how warm the person runs, where they run, and which
 * units they read in.
 *
 * **Everything except the thermal level is optional, and that is the
 * requirement rather than laziness.** A denied geolocation permission must
 * not block onboarding, and the manual city fallback is a label with no
 * coordinates behind it — so a runner can finish O1 having answered one
 * question, which is the two-tap target.
 *
 * Error copy lives here rather than in the form, per the Forms & failure
 * contract: one schema, run on both sides.
 */
export const calibrationInput = z
  .object({
    thermalLevel: thermalLevelSchema,
    /**
     * The provider's name for the place the runner found and confirmed
     * (round 26 #12) — a label for a human, never parsed into coordinates.
     * Up to 200, because it is Visual Crossing's `resolvedAddress`, which
     * the weather module caps there.
     */
    cityLabel: z
      .string()
      .trim()
      .min(1, { message: "Tell us where you run, or skip this." })
      .max(200)
      .optional(),
    lat: profileLatitude.optional(),
    lng: profileLongitude.optional(),
    /**
     * Find's stamp on the city (`place-stamp.ts`), handed back with it.
     */
    stamp: placeStampSchema.optional(),
    tempUnit: tempUnitSchema.optional(),
    distanceUnit: distanceUnitSchema.optional(),
  })
  // A label with no coordinates is only ever typed text nobody found: a
  // found city arrives with where it is (Use this made it the chip), the
  // browser's location arrives as coordinates alone, and a blank field is
  // no answer. Here rather than in the form, so the server refuses it too
  // (FEED-5 review).
  .refine(
    ({ cityLabel, lat, lng }) =>
      cityLabel === undefined || (lat !== undefined && lng !== undefined),
    { path: ["cityLabel"], message: CITY_UNCONFIRMED },
  );
export type Calibration = z.infer<typeof calibrationInput>;

/**
 * What the units sub-page writes: the two display units.
 *
 * **Required here, optional in `calibrationInput`, and the difference is
 * the screen.** O1 offers a guess from the locale and must let someone
 * finish having answered one question, so its units are optional. Settings
 * shows the values a person already has and asks them to confirm or change
 * them — an absent unit there would mean "unset the thing you can see",
 * which no control on that screen expresses.
 *
 * The thermal level is deliberately not here. Recalibrating is O1's
 * question, reached from settings as a link, because it is five answers
 * with a visible offset and not a row in a preferences form (requirement
 * 6). One question, one place it is asked.
 */
export const unitsInput = z.object({
  tempUnit: tempUnitSchema,
  distanceUnit: distanceUnitSchema,
});

/**
 * The sharing sub-page's one answer.
 *
 * **Its own schema, because it is its own form** (round 22, item 20:
 * *"Each sub-page is its own small form with its own Save"*). A save on
 * the units page cannot carry a stale sharing default, and the other way
 * round, because neither sends the other's field at all.
 */
export const sharingInput = z.object({
  /**
   * The per-entry toggle's starting position, never a lock: the contract
   * is "public by default with a per-entry toggle and a per-user default
   * preference", and this is only the third of those.
   *
   * The writable subset (D-109, design 131), so nothing can make `groups`
   * a default before groups ship.
   */
  defaultAudience: writableAudienceSchema,
});
export type UnitsChoice = z.infer<typeof unitsInput>;
export type SharingChoice = z.infer<typeof sharingInput>;

/**
 * Settings › Privacy's NEW RUNS save: the default, and the revision of it
 * the page loaded (design 321, #1403), so a late duplicate of an older
 * save writes nothing.
 */
export const saveSharingInput = sharingInput.extend({
  seenRevision: seenRevisionSchema,
});
export type SharingPress = z.infer<typeof saveSharingInput>;

/**
 * Why a PUBLIC default was refused (round 41 #86b): the first sentence of
 * the line NEW RUNS shows in the Public row's place while the profile is
 * off, which `NO_PUBLIC_DEFAULT_LINE` builds from this. Only a stale page
 * can send one, since the row is absent then.
 */
export const PUBLIC_DEFAULT_NEEDS_PROFILE =
  "Public is a choice here once your profile is public.";

/**
 * The rule a sharing default is held to on the server (D-151): `world`
 * only while the runner's profile is public. A schema rather than an `if`
 * so the refusal reaches the form as the field's own message, as every
 * other rule on it does.
 */
export const sharingDefaultRule = z
  .object({
    defaultAudience: writableAudienceSchema,
    publicProfile: z.boolean(),
  })
  .refine(
    ({ defaultAudience, publicProfile }) =>
      defaultAudience !== "world" || publicProfile,
    { path: ["defaultAudience"], message: PUBLIC_DEFAULT_NEEDS_PROFILE },
  );

/**
 * Settings › Privacy's PUBLIC PROFILE group (round 41 #86b): one switch's
 * answer per save, since the group saves as you switch. Strict, so a save
 * of one switch can never carry the other's value.
 */
export const publicProfileInput = z.union([
  z.strictObject({
    publicProfile: z.boolean(),
    seenRevision: seenRevisionSchema,
  }),
  z.strictObject({
    publicCloset: z.boolean(),
    seenRevision: seenRevisionSchema,
  }),
]);
/**
 * One switch's press: its answer, and the revision of that switch the
 * page loaded (design 321, #1403).
 */
export type PublicProfilePress = z.infer<typeof publicProfileInput>;
export type Preferences = UnitsChoice & SharingChoice;

/**
 * What P2.5 writes: a brand, and optionally which one of that brand's.
 *
 * **Brand required, model optional** — design §AC rule 04. Brand alone is
 * a true answer, and the error copy says so rather than demanding both,
 * because the screen's own caption promises it ("Brand alone is enough").
 */
export const nameIdentityInput = z.object({
  brand: z
    .string()
    .overwrite(withoutHiddenControls)
    .trim()
    .min(1, { message: "Which brand? That alone is enough." })
    .max(GARMENT_BRAND_MAX),
  model: z
    .string()
    .overwrite(withoutHiddenControls)
    .trim()
    .min(1)
    .max(GARMENT_NAME_MAX)
    .optional(),
});
export type NameIdentity = z.infer<typeof nameIdentityInput>;

/**
Which garment to name, alongside the identity to give it.
*/
export const nameGarmentInput = nameIdentityInput.extend({
  // A ULID, not any non-empty string. Wardrobe item ids are ULIDs and
  // `closet/inputs.ts` already validates them that way — this is a trust
  // boundary, and `min(1)` would wave through anything a client sent.
  itemId: ulidSchema,
  // The brand and name the page showed the piece with, as stored, so the
  // naming is held to them (#1407, design 325): a late copy after a rename
  // is refused. A tab open across the deploy sends none; a reload does.
  shown: z.object({
    brand: z.string().max(GARMENT_BRAND_MAX).nullable(),
    name: z.string().max(GARMENT_NAME_MAX),
  }),
});

/**
What the page showed a piece with, as a naming sends it back.
*/
export type ShownName = z.infer<typeof nameGarmentInput>["shown"];

/**
What the brand field has been typed so far.
*/
export const brandPrefixInput = z.object({ brand: z.string().max(60) });

/**
 * Settings › Sharing's "Count my runs in anonymous totals" (D-108 D): the
 * switch's one answer, saved on toggle. Its own schema for `sharingInput`'s
 * reason: it is its own control, and saving it carries nothing else.
 */
export const countInTotalsInput = z.object({
  countInTotals: z.boolean(),
  // The revision of the switch the page loaded (design 321, #1403).
  seenRevision: seenRevisionSchema,
});
export type CountInTotalsPress = z.infer<typeof countInTotalsInput>;

/**
The switch as stored: its value, and its revision for the next press.
*/
export interface CountInTotalsState {
  countInTotals: boolean;
  revision: number;
}
