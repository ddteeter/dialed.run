/**
 * The runner's record in a band, in process: the same `ops/` functions
 * the web's server functions call, each by the band's floor.
 */
import type { RecordPort } from "../../dsl";
import { verdictScale } from "../../../src/lib/contracts";
import { bandFloorC } from "../../../src/lib/contracts/temperature";
import {
  bandSignalsForEntry,
  itemBandWearStat,
  recentRunsInBand,
  verdictBandCounts,
} from "../../../src/modules/feed/ops";

export function recordPort(userId: string): RecordPort {
  return {
    inBand: async (feelsLikeC) => {
      const floor = bandFloorC(feelsLikeC);
      const counts = await verdictBandCounts(userId, floor);
      const kits = await recentRunsInBand(userId, floor);
      return {
        verdicts: verdictScale
          .map(({ value }) => ({ verdict: value, count: counts[value] ?? 0 }))
          .filter(({ count }) => count > 0),
        kitIds: kits.map(({ id }) => id),
      };
    },
    ofKit: async (kitId, feelsLikeC) => {
      const { garments } = await bandSignalsForEntry(
        userId,
        kitId,
        bandFloorC(feelsLikeC),
      );
      return Object.entries(garments).map(([pieceId, record]) => ({
        pieceId,
        ...record,
      }));
    },
    wearOf: (pieceId, feelsLikeC) =>
      itemBandWearStat(userId, pieceId, bandFloorC(feelsLikeC)),
  };
}
