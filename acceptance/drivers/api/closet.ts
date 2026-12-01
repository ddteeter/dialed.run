/**
 * The closet port over the closet module's service layer, the way
 * `src/modules/closet/functions.ts`'s handlers call it: each write parses
 * with the same input schema, then calls the same service function, as
 * the signed-up runner.
 *
 * Deep imports (design 282's debt): `newItemInput`, `itemIdInput` and
 * `closetFiltersInput` (`src/modules/closet/inputs.ts`), and
 * `createItem`, `retireItem` and `withResolvedProduct`
 * (`src/modules/closet/service.ts:266`, `:375`, `:1025`), none of which
 * the door holds since 261's C1 dropped the names no source file imports.
 * They clear at P1's `ops.ts`.
 */
import { attempt, type ClosetPort, type PieceView } from "../../dsl";
import { coreDb, primaryCoreDb } from "../../../src/env";
import { type ClosetItemView, listItems } from "../../../src/modules/closet";
import {
  closetFiltersInput,
  itemIdInput,
  newItemInput,
} from "../../../src/modules/closet/inputs";
import {
  createItem,
  retireItem,
  withResolvedProduct,
} from "../../../src/modules/closet/service";
import { refusalOf } from "./refusals";

const METRES_PER_KM = 1000;

function pieceOf({ item, performance }: ClosetItemView): PieceView {
  return {
    pieceId: item.id,
    name: item.name,
    category: item.category,
    retired: item.retired,
    runCount: performance?.summary.runCount ?? 0,
    distanceKm: (performance?.summary.mileageM ?? 0) / METRES_PER_KM,
  };
}

export function closetPort(userId: string): ClosetPort {
  return {
    addPiece: (input) =>
      attempt(async () => {
        // createItemFn's handler, as it reads: one primary client, since
        // whether the runner is confirmed decides a shared product row.
        const data = newItemInput.parse({ garment: input });
        const client = primaryCoreDb();
        const garment = await withResolvedProduct(client, data.garment, userId);
        const item = await createItem(
          client,
          userId,
          garment,
          "manual",
          data.idempotencyKey,
        );
        return { pieceId: item.id };
      }, refusalOf),
    retirePiece: (pieceId) =>
      attempt(async () => {
        const data = itemIdInput.parse({ itemId: pieceId });
        // retireItemFn's handler, as it reads.
        await retireItem(primaryCoreDb(), userId, data.itemId);
      }, refusalOf),
    pieces: async () => {
      const data = closetFiltersInput.parse({ includeRetired: true });
      const { items } = await listItems(coreDb(), userId, data);
      return items.map((view) => pieceOf(view));
    },
  };
}
