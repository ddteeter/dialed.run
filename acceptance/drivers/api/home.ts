/**
 * A runner's home place, saved the way Your conditions' Use this saves
 * one (`saveConditionsCityAction`, `src/modules/feed/functions.ts`): the
 * place parsed with `placeInput`, carrying the stamp Find puts on a
 * place the provider found, and written by onboarding's `saveFoundPlace`.
 * A run logged by hand takes its weather from here, and so does the Call.
 *
 * Every import is a door. The zone fill after the write is the product's
 * own: it asks the weather module, whose provider answers as the world's
 * weather does (`world.ts`), and the fill is awaited before the runner
 * is handed back, so nothing of it is left running into the spec.
 */
import { coreDb } from "../../../src/env";
import {
  placeInput,
  placeStampsFromEnv,
  saveFoundPlace,
} from "../../../src/modules/onboarding";
import { captureException } from "../../../src/modules/ops";
import { timeZoneAtFor } from "../../../src/modules/weather";

export interface Home {
  readonly cityLabel: string;
  readonly lat: number;
  readonly lng: number;
}

export async function saveHome(userId: string, home: Home): Promise<void> {
  const found = { address: home.cityLabel, lat: home.lat, lng: home.lng };
  const data = placeInput.parse({
    ...home,
    stamp: await placeStampsFromEnv().stamp(found),
  });
  const filling: Promise<unknown>[] = [];
  await saveFoundPlace(coreDb(), userId, data, {
    verifyStamp: placeStampsFromEnv().verifyStamp,
    zones: {
      zoneAt: timeZoneAtFor(userId),
      report: captureException,
      keepAlive: (work) => {
        filling.push(work);
      },
    },
  });
  await Promise.all(filling);
}
