/**
 * What the app asks at launch (design 378, #1911): the runner's address,
 * the gate in front of the app, and whether onboarding is owed. Each
 * gate the app does not serve it hands to the web.
 */
import { z } from "zod";

import { EMAIL_MAX_LENGTH, textUpTo } from "../../sized";
import { distanceUnitSchema, tempUnitSchema } from "../profile";

/**
The longest IANA zone name there is, with room.
*/
const ZONE_MAX = 64;

/**
 * `GET /v1/account`: the address, and whether it is confirmed.
 */
export function apiAccountSchema() {
  return z.strictObject({
    email: textUpTo(EMAIL_MAX_LENGTH).min(1),
    emailConfirmed: z.boolean(),
  });
}

/**
 * `GET /v1/account/preferences`: the units the runner reads in, and the
 * zone of their place. No zone while they have given no place: the app
 * then reads times on the phone's own clock.
 */
export function apiPreferencesSchema() {
  return z.strictObject({
    units: z.strictObject({
      temperature: tempUnitSchema,
      distance: distanceUnitSchema,
    }),
    timeZone: z.string().max(ZONE_MAX).optional(),
  });
}

/**
 * What stands between a signed-in runner and the app, first come first:
 * the account is set to be deleted, the terms moved, a moderator renamed
 * them, they have no handle, or nothing does.
 */
export const accountGates = [
  "leaving",
  "needs-terms",
  "renamed",
  "needs-handle",
  "has-handle",
] as const;

/**
`GET /v1/account/gate`.
*/
export function apiAccountGateSchema() {
  return z.strictObject({ gate: z.enum(accountGates) });
}

/**
`GET /v1/account/onboarding`: whether the runner has yet to finish it.
*/
export function apiOnboardingSchema() {
  return z.strictObject({ required: z.boolean() });
}
