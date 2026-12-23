/**
 * What the app asks at launch (design 378, #1911), through the same
 * `ops/` functions the web's server functions call.
 */
import type { z } from "zod";

import { coreDb } from "../../env";
import type {
  apiAccountGateSchema,
  apiAccountSchema,
  apiOnboardingSchema,
  apiPreferencesSchema,
} from "../../lib/contracts/api-v1/account";
import type { apiAccountTotalsSchema } from "../../lib/contracts/api-v1/kits";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { handleGate, ownAddressView } from "../account/ops";
import { unitsFor } from "../feed/ops";
import { viewerZone } from "../notifications/ops";
import { countsInTotals, requiresOnboarding } from "../onboarding/ops";

interface InSession {
  readonly session: ApiSession;
}

/**
`GET /v1/account`.
*/
export async function accountAnswer({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiAccountSchema>>> {
  const { email, isVerified } = await ownAddressView(coreDb(), session.userId);
  return { email, emailConfirmed: isVerified };
}

/**
`GET /v1/account/preferences`.
*/
export async function accountPreferences({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiPreferencesSchema>>> {
  const [{ temp, distance }, { homeZone }] = await Promise.all([
    unitsFor(coreDb(), session.userId),
    viewerZone(coreDb(), session.userId),
  ]);
  return { units: { temperature: temp, distance }, timeZone: homeZone };
}

/**
 * `GET /v1/account/gate`. A session row's runner is always signed in, so
 * the web's "signed-out" is no answer here, which the gate's type says.
 */
export async function accountGate({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiAccountGateSchema>>> {
  const { gate } = await handleGate(coreDb(), session.userId);
  return { gate };
}

/**
`GET /v1/account/onboarding`.
*/
export async function onboardingAnswer({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiOnboardingSchema>>> {
  return { required: await requiresOnboarding(coreDb(), session.userId) };
}

/**
`GET /v1/account/totals`.
*/
export async function accountTotals({
  session,
}: InSession): Promise<z.input<ReturnType<typeof apiAccountTotalsSchema>>> {
  return countsInTotals(coreDb(), session.userId);
}
