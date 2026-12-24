/**
 * The runner's record in a band over `/v1`, as the app reads it (design
 * 395): each read names the band by its floor.
 */
import type { RecordPort } from "../../dsl";
import {
  bandVerdictsSchema,
  closetPieceWearSchema,
  kitSchemas,
  kitSignalsSchema,
} from "../../../src/lib/contracts/api-v1/kits";
import { verdictValues } from "../../../src/lib/contracts/api-v1/runs";
import { bandFloorC } from "../../../src/lib/contracts/temperature";
import type { Read } from "./transport";

function inBandOf(feelsLikeC: number): string {
  return `?bandFloorC=${String(bandFloorC(feelsLikeC))}`;
}

export function appRecord(read: Read): RecordPort {
  return {
    inBand: async (feelsLikeC) => {
      const band = inBandOf(feelsLikeC);
      const verdicts = bandVerdictsSchema().parse(
        await read(`/v1/band-verdicts${band}`),
      );
      const kits = kitSchemas().bandRuns.parse(
        await read(`/v1/band-runs${band}`),
      );
      return {
        verdicts: verdicts.data
          .map(({ verdict, count }) => ({
            verdict: verdictValues()[verdict],
            count,
          }))
          .filter(({ count }) => count > 0),
        kitIds: kits.data.map(({ kitId }) => kitId),
      };
    },
    ofKit: async (kitId, feelsLikeC) => {
      const { data } = kitSignalsSchema().parse(
        await read(`/v1/kits/${kitId}/signals${inBandOf(feelsLikeC)}`),
      );
      return data.pieces;
    },
    wearOf: async (pieceId, feelsLikeC) => {
      const { data } = closetPieceWearSchema().parse(
        await read(`/v1/closet/pieces/${pieceId}/wear${inBandOf(feelsLikeC)}`),
      );
      return data;
    },
  };
}
