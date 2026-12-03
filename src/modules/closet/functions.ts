/**
 * Server-fn glue (imported directly by route files, per modules/auth's
 * pattern) — keeps ./index.ts loadable in the vitest workers pool with no
 * TanStack virtual entries.
 */
import { createServerFn } from "@tanstack/react-start";

import { coreDb, env, primaryCoreDb } from "../../env";
import { noInput } from "../../lib/no-input";
import { requireUserId } from "../auth";
import {
  readProductLink,
  startingValuesForMany,
} from "../enrichment/link-reads";
import { viewerZone } from "../notifications";
import { captureException } from "../ops/sentry";
import { isDeniedLink } from "../safety/rules";
import {
  addDraft,
  addFilledDrafts,
  deleteDraft,
  draftGarmentInput,
  draftIdInput,
  draftOrBack,
  listDrafts,
  pasteDrafts,
  pasteDraftsInput,
  readWaitingDrafts,
  type DraftList,
  type DraftReads,
} from "./drafts";
import {
  closetFiltersInput,
  itemIdInput,
  nearbyInput,
  newItemInput,
  garmentPhotoFrom,
  photoRemovalInput,
  updateItemInput,
} from "./inputs";
import { closetNearby } from "./nearby";
import { removeItemPhoto, uploadPhotoFromForm } from "./photos";
import {
  createItem,
  withResolvedProduct,
  deleteItem,
  getItemDetailWithPairs,
  listItems,
  retireItem,
  unretireItem,
  updateItemWithProduct,
} from "./service";
import { addFromTapList, tapListSelectionSchema } from "./tap-list";

function db() {
  return coreDb();
}

export const listItemsFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => closetFiltersInput.parse(data ?? {}))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return listItems(db(), userId, data);
  });

/**
F's rail card (round 26 #10, Round 55 · 193), less the piece being edited.
*/
export const closetNearbyFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => nearbyInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return closetNearby(db(), userId, data?.exceptItemId);
  });

export const getItemFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => itemIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return getItemDetailWithPairs(db(), userId, data.itemId);
  });

export const createItemFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => newItemInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    // Resolved here rather than in the browser: it is a rule about what a
    // garment *is*, so it belongs where the garment is written and not
    // somewhere a caller can forget to go. The primary, because whether
    // the runner is confirmed decides a shared product row (#1324).
    const client = primaryCoreDb();
    const garment = await withResolvedProduct(client, data.garment, userId);
    return createItem(client, userId, garment, "manual", data.idempotencyKey);
  });

export const updateItemFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => updateItemInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    // Same rule as create: editing a garment into a brand + model is how a
    // generic piece becomes a specific one (P2.5), and that is exactly when
    // it should gain a product and a type.
    return updateItemWithProduct(
      primaryCoreDb(),
      userId,
      data.itemId,
      data.garment,
    );
  });

export const retireItemFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => itemIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return retireItem(primaryCoreDb(), userId, data.itemId);
  });

export const unretireItemFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => itemIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return unretireItem(primaryCoreDb(), userId, data.itemId);
  });

export const deleteItemFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => itemIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await deleteItem(primaryCoreDb(), userId, data.itemId);
  });

export const addFromTapListFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => tapListSelectionSchema.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return addFromTapList(primaryCoreDb(), userId, data);
  });

export const uploadPhotoFn = createServerFn({ method: "POST" })
  .validator(garmentPhotoFrom)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return uploadPhotoFromForm(primaryCoreDb(), userId, data);
  });

export const removePhotoFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => photoRemovalInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await removeItemPhoto(
      primaryCoreDb(),
      userId,
      data.itemId,
      captureException,
      data.photoKey,
    );
  });

/**
 * Enrichment's link reads for one runner's drafts (design 319), with this
 * Worker's bindings: each link read on the primary, since the read claims
 * a row, and the fills from `client`.
 */
function draftReads(
  userId: string,
  client: ReturnType<typeof coreDb>,
): DraftReads {
  return {
    read: (url) =>
      readProductLink(primaryCoreDb(), url, userId, {
        queue: env.ENRICHMENT_QUEUE,
        captureException,
        isDenied: isDeniedLink,
      }),
    fills: (readIds, now) => startingValuesForMany(client, readIds, now),
  };
}

/**
The bulk paste (390.4): each link read and drafted.
*/
const pasteDraftsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => pasteDraftsInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    const client = primaryCoreDb();
    return pasteDrafts(client, userId, data, draftReads(userId, client));
  });

/**
 * The runner's drafts, each with its state and fill, and their clock
 * zone for when NO READS LEFT ends; the list polls it.
 */
export const listDraftsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<DraftList> => {
    const userId = await requireUserId();
    const client = db();
    const [drafts, viewer] = await Promise.all([
      listDrafts(client, userId, draftReads(userId, client)),
      viewerZone(client, userId),
    ]);
    return { drafts, viewer };
  },
);

/**
"Read N links" under the NO READS LEFT drafts (395.7, Design 398).
*/
const readWaitingDraftsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => noInput.parse(data))
  .handler(async () => {
    const userId = await requireUserId();
    const client = primaryCoreDb();
    return readWaitingDrafts(client, userId, draftReads(userId, client));
  });

/**
One draft for its page in F; a draft already gone sends the runner back.
*/
export const getDraftFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => draftIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    const client = db();
    const drafts = await listDrafts(client, userId, draftReads(userId, client));
    return draftOrBack(drafts, data.draftId);
  });

/**
A draft added from F, as the runner confirmed or fixed it.
*/
export const addDraftFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => draftGarmentInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return addDraft(primaryCoreDb(), userId, data.draftId, data.garment);
  });

/**
"Add N filled pieces": one bounded run, which the page repeats.
*/
const addFilledDraftsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => noInput.parse(data))
  .handler(async () => {
    const userId = await requireUserId();
    const client = primaryCoreDb();
    return addFilledDrafts(client, userId, draftReads(userId, client));
  });

/**
A draft the runner removes (Design 392, Round 67).
*/
export const removeDraftFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => draftIdInput.parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await deleteDraft(primaryCoreDb(), userId, data.draftId);
  });

/**
 * Bulk paste's server functions as `BulkPaste` takes them, so the
 * closet's drafts page and P2.5, which both show it, wire it once.
 */
export const bulkPasteActions = {
  paste: (press: { text: string; idempotencyKey: string }) =>
    pasteDraftsFn({ data: press }),
  list: () => listDraftsFn(),
  addFilled: () => addFilledDraftsFn({ data: {} }),
  readWaiting: () => readWaitingDraftsFn({ data: {} }),
};
