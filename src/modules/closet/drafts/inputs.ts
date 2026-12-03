/**
 * The drafts server functions' input contracts (design 319), kept out of
 * `closet/functions.ts` so a test can reach them, as `closet/inputs.ts`
 * is.
 */
import { z } from "zod";

import { garmentSchema, MAX_PRODUCT_LINK_LENGTH } from "../../../lib/contracts";
import { ulidSchema } from "../../../lib/ids";
import { PASTE_LINK_CAP } from "./lines";

/**
 * The longest paste taken: twice the cap's worth of the longest links,
 * room for the lines past the cap and the ones that are not links to come
 * back, and no more, so a paste is never a store of text.
 */
export const PASTE_TEXT_MAX = 2 * PASTE_LINK_CAP * MAX_PRODUCT_LINK_LENGTH;

export const pasteDraftsInput = z.object({
  text: z.string().max(PASTE_TEXT_MAX, "Paste fewer links at once."),
  // One per press (law 8b; #1407, design 325), so a late copy drafts
  // nothing again after the drafts were added or removed. A tab open
  // across the deploy sends none and is refused; a reload mints one.
  idempotencyKey: ulidSchema,
});

/**
A paste's press, as the box sends it.
*/
export type PastePress = z.infer<typeof pasteDraftsInput>;

export const draftIdInput = z.object({ draftId: ulidSchema });

export const draftGarmentInput = z.object({
  draftId: ulidSchema,
  garment: garmentSchema,
});
