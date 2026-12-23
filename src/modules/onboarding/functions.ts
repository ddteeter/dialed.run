/**
 * Server-fn glue (imported directly by route files, per modules/auth's
 * pattern) — keeps this module's other files loadable in the vitest
 * workers pool with no TanStack virtual entries.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { coreDb, primaryCoreDb, waitUntil } from "../../env";
import { cityLookupInput, placeInput } from "../../lib/contracts/city-lookup";
import { isFirstPartyRequest } from "../../lib/fetch-site";
import { nowSeconds } from "../../lib/now";
import { noInput } from "../../lib/no-input";
import { optionalUserId, requireUserId, verifiedUserId } from "../auth";
import { nameItem } from "../closet";
import { purgePublicPagesFor } from "../ops/public-web";
import { captureException } from "../ops/sentry";
import { climateNormalsFor, findCities, timeZoneAtFor } from "../weather";
import { setCountInTotals } from "./aggregate-prefs";
import {
  brandPrefixInput,
  calibrationInput,
  countInTotalsInput,
  nameGarmentInput,
  publicProfileInput,
  saveSharingInput,
  unitsInput,
} from "./inputs";
import { lookUpCity } from "./place";
import { placeStampsFromEnv } from "./place-stamp-env";
import {
  completeOnboarding,
  currentSettings,
  saveFoundCalibration,
  saveFoundPlace,
  savePreferences,
} from "./profile";
import { countsInTotals, requiresOnboarding } from "./ops";
import { saveSharing, setPublicProfile } from "./public-profile";
import { namedResult, namingOffer, namingSuggestions } from "./naming";
import { isPrivacyReviewDue, markPrivacySeen } from "./privacy-review";
import { normalsForRequest, starterList } from "./starter-list";
import { unitsFromLocale } from "./units-from-locale";

function db() {
  return coreDb();
}

/**
The place writer's zone lookup, counted against the runner's weather budget
(SA-M13), where its failures go, and what keeps the Worker alive while it
finishes after the answer (design 142).
*/
function zonesFor(userId: string) {
  return {
    zoneAt: timeZoneAtFor(userId),
    report: captureException,
    keepAlive: waitUntil,
  };
}

export const localeUnitsQuery = createServerFn({ method: "GET" }).handler(() =>
  unitsFromLocale(getRequestHeaders().get("accept-language")),
);

export const saveCalibrationFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => calibrationInput().parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return saveFoundCalibration(db(), userId, data, {
      verifyStamp: placeStampsFromEnv().verifyStamp,
      zones: zonesFor(userId),
    });
  });

/**
 * Location denied: Use this on the place Find came back with (round 26
 * #12) saves it as the profile's place, through the one writer of those
 * columns (FEED-5), with the zone it is in (design 142), and the tab never
 * asks again.
 */
export const saveConditionsCityAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => placeInput().parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return saveFoundPlace(db(), userId, data, {
      verifyStamp: placeStampsFromEnv().verifyStamp,
      zones: zonesFor(userId),
    });
  });

export const starterListQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    const isFirstParty = isFirstPartyRequest(getRequestHeaders());
    const normalsFor = climateNormalsFor(userId);
    return starterList(
      db(),
      userId,
      normalsForRequest(isFirstParty, normalsFor),
    );
  },
);

export const completeOnboardingFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => noInput.parse(data))
  .handler(async () =>
    completeOnboarding(db(), await requireUserId(), getRequestHeaders()),
  );

export const settingsQuery = createServerFn({ method: "GET" }).handler(
  async () => currentSettings(db(), await requireUserId()),
);

/**
 * What every settings sub-page loader needs: the current settings and the
 * bell's state, resolved together. Takes the bell's promise already in
 * flight, rather than importing modules/notifications' functions
 * here — this file is onboarding's own server-fn glue, and reaching into
 * another module's `functions.ts` would be the deep-import
 * `no-cross-module-deep-imports` forbids. The two settings sub-page routes
 * (units, sharing) call this instead of each hand-rolling the same
 * `Promise.all`. Generic over the bell's state, so this module names no
 * type of `notifications`' (design 276).
 */
export async function settingsSubPageData<TBell>(
  bell: Promise<TBell>,
): Promise<{
  current: Awaited<ReturnType<typeof settingsQuery>>;
  bell: TBell;
}> {
  const [current, resolvedBell] = await Promise.all([settingsQuery(), bell]);
  return { current, bell: resolvedBell };
}

export const saveUnitsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => unitsInput.parse(data))
  .handler(async ({ data }) =>
    savePreferences(db(), await requireUserId(), data),
  );

/**
 * Settings › Privacy's NEW RUNS. A PUBLIC default is refused unless the
 * runner's profile is public (D-151), in the write itself (`saveSharing`).
 * Unconfirmed runners may save, since a default is seen by nobody and
 * their entries start private whatever it says (D-50).
 */
export const saveSharingFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => saveSharingInput.parse(data))
  .handler(async ({ data }) =>
    saveSharing(primaryCoreDb(), await requireUserId(), data),
  );

/**
 * Settings › Privacy's PUBLIC PROFILE switches (round 41 #86b), saved as
 * they are switched. A public profile is seen by anyone, so it waits for
 * a confirmed address (D-113), and the refusal opens "Confirm your email
 * first". A confirmed address is never lost, so nobody is left unable to
 * turn one off.
 */
export const setPublicProfileFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => publicProfileInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await verifiedUserId();
    return setPublicProfile(
      primaryCoreDb(),
      userId,
      data,
      purgePublicPagesFor(userId),
    );
  });

/**
 * The runner's own totals setting alone, for A3's private line: the
 * verdict page needs nothing else of the settings.
 */
export const countInTotalsQuery = createServerFn({ method: "GET" }).handler(
  async () => countsInTotals(db(), await requireUserId()),
);

/**
 * Settings › Sharing's "Count my runs in anonymous totals" (D-108 D),
 * saved on toggle. Unconfirmed runners too (owner, 2026-10-11): it is the
 * runner's own privacy choice, nobody else sees it, and opting out must
 * never wait behind the confirm sheet.
 */
export const setCountInTotalsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => countInTotalsInput.parse(data))
  .handler(async ({ data }) =>
    setCountInTotals(primaryCoreDb(), await requireUserId(), data),
  );

/**
 * U1's REVIEW tag on Privacy (R55·230): the runner's own state, seen by
 * nobody else, so `settingsQuery`'s class.
 */
export const isPrivacyReviewDueQuery = createServerFn({
  method: "GET",
}).handler(async () => isPrivacyReviewDue(db(), await requireUserId()));

/**
 * Opening Privacy clears its REVIEW tag (R55·230). The runner's own
 * state, so an unconfirmed runner stamps it too.
 */
export const markPrivacySeenFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => noInput.parse(data))
  .handler(async () =>
    markPrivacySeen(db(), await requireUserId(), nowSeconds()),
  );

/**
 * Find (round 26 #12; #967): the cities a typed place could be, once, when
 * the runner presses Find — never per keystroke — through weather's
 * `findCities` (GeoNames, in our own database). Saves nothing. O1's city
 * step and Your conditions both call it; what Use this then does is
 * theirs.
 */
export const lookUpCityFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => cityLookupInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return lookUpCity({
      label: data.label,
      timeZone: data.timeZone,
      finder: findCities,
      stamp: placeStampsFromEnv().stamp,
      report: captureException,
      userId,
    });
  });

export const requiresOnboardingQuery = createServerFn({
  method: "GET",
}).handler(async () => requiresOnboarding(db(), await optionalUserId()));

export const namingOfferQuery = createServerFn({ method: "GET" }).handler(
  async () => namingOffer(db(), await requireUserId()),
);

export const nameGarmentFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => nameGarmentInput().parse(data))
  .handler(async ({ data }) =>
    namedResult(
      await nameItem(
        primaryCoreDb(),
        await requireUserId(),
        data.itemId,
        data,
        data.shown,
      ),
    ),
  );

export const namingSuggestionsQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => brandPrefixInput.parse(data))
  .handler(async ({ data }) => {
    // Other runners' brand and product names: signed-in only (D-58, F1).
    await requireUserId();
    return namingSuggestions(db(), data.brand);
  });
