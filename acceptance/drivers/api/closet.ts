/**
 * The closet port over the closet module's service layer, the way
 * `src/modules/closet/functions.ts`'s handlers call it: each write parses
 * with the same input schema, then calls the same service function, as
 * the signed-up runner.
 *
 * Deep imports (design 282's debt): `newItemInput`, `itemIdInput` and
 * `closetFiltersInput` (`src/modules/closet/inputs.ts`), and
 * `createItemWithProduct` and `retireItem`
 * (`src/modules/closet/service.ts`), none of which
 * the door holds since 261's C1 dropped the names no source file imports.
 * They clear at P1's `ops.ts`.
 */
import {
  accepted,
  attempt,
  type ClosetPort,
  type PieceView,
  refused,
} from "../../dsl";
import { coreDb, env, primaryCoreDb } from "../../../src/env";
import { type ClosetItemView } from "../../../src/modules/closet";
import {
  getItemDetailWithPairs,
  listItems,
} from "../../../src/modules/closet/ops";
import {
  closetFiltersInput,
  itemIdInput,
  newItemInput,
} from "../../../src/modules/closet/inputs";
import { newUlid } from "../../../src/lib/ids";
import {
  createItemWithProduct,
  retireItem,
} from "../../../src/modules/closet/service";
import {
  readProductLink,
  startingValuesFor,
} from "../../../src/modules/enrichment/ops";
import { garmentBandCountOrNone } from "../../../src/modules/feed/ops";
import { captureException } from "../../../src/modules/ops/sentry";
import { isDeniedLink } from "../../../src/modules/safety/rules";
import { refusalOf } from "./refusals";

const METRES_PER_KM = 1000;

function pieceOf({
  item,
  performance,
}: Pick<ClosetItemView, "item" | "performance">): PieceView {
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
        // createItemFn's handler, as it reads: the primary, since whether
        // the runner is confirmed decides a shared product row. A key per
        // press, as F mints one on mount.
        const data = newItemInput.parse({
          garment: input,
          idempotencyKey: newUlid(),
        });
        const item = await createItemWithProduct(
          primaryCoreDb(),
          userId,
          data.garment,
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
    openPiece: async (pieceId) => {
      const data = itemIdInput.parse({ itemId: pieceId });
      // getItemFn's handler, as it reads.
      const opened = await attempt(
        () => getItemDetailWithPairs(coreDb(), userId, data.itemId),
        refusalOf,
      );
      return opened.ok ? pieceOf(opened.value) : undefined;
    },
    pasteLink: async (url) => {
      // readProductLinkFn's handler, as it reads.
      const read = await readProductLink(primaryCoreDb(), url, userId, {
        queue: env.ENRICHMENT_QUEUE,
        captureException,
        isDenied: isDeniedLink,
      });
      if (read.state !== "unread") {
        return accepted({ readId: read.readId, state: read.state });
      }
      if (read.reason === "not-a-link") return refused("invalid", "url");
      throw new Error(`the link was not read: ${read.reason}`);
    },
    linkRead: async (readId) => {
      const { state } = await startingValuesFor(coreDb(), readId);
      return { readId, state };
    },
    bandsWorn: (pieceId) => garmentBandCountOrNone(coreDb(), userId, pieceId),
  };
}
