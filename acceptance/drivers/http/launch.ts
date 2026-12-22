/**
 * What the app asks `/v1` as it opens (design 395): the account, its
 * gate, whether onboarding is owed, and the runner's units.
 */
import type { LaunchPort } from "../../dsl";
import {
  apiAccountGateSchema,
  apiAccountSchema,
  apiOnboardingSchema,
  apiPreferencesSchema,
} from "../../../src/lib/contracts/api-v1/account";
import type { Read } from "./transport";

export function appLaunch(read: Read): LaunchPort {
  return {
    open: async () => {
      const account = apiAccountSchema().parse(await read("/v1/account"));
      const { gate } = apiAccountGateSchema().parse(
        await read("/v1/account/gate"),
      );
      const onboarding = apiOnboardingSchema().parse(
        await read("/v1/account/onboarding"),
      );
      const { units } = apiPreferencesSchema().parse(
        await read("/v1/account/preferences"),
      );
      return {
        isConfirmed: account.emailConfirmed,
        gate,
        temperature: units.temperature,
        distance: units.distance,
        isOnboarding: onboarding.required,
      };
    },
  };
}
