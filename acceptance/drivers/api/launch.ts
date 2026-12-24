/**
 * What the app asks as it opens, in process: the same `ops/` functions
 * the web's server functions call.
 */
import type { LaunchPort } from "../../dsl";
import { coreDb } from "../../../src/env";
import { handleGate, ownAddressView } from "../../../src/modules/account/ops";
import { unitsFor } from "../../../src/modules/feed/ops";
import { requiresOnboarding } from "../../../src/modules/onboarding/ops";

export function launchPort(userId: string): LaunchPort {
  return {
    open: async () => {
      const { isVerified } = await ownAddressView(coreDb(), userId);
      const { gate } = await handleGate(coreDb(), userId);
      const { temp, distance } = await unitsFor(coreDb(), userId);
      return {
        isConfirmed: isVerified,
        gate,
        temperature: temp,
        distance,
        isOnboarding: await requiresOnboarding(coreDb(), userId),
      };
    },
  };
}
