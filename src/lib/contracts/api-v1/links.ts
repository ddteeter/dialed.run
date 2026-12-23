/**
 * A pasted link's read on the wire (design 378 §B): what
 * `POST /v1/link-reads` starts and `GET /v1/link-reads/{readId}` polls.
 * A link that was not read is a problem, never an answer here.
 */
import { z } from "zod";

import { MAX_PRODUCT_LINK_LENGTH } from "../common";
import { allGarmentTypes } from "../garment-fields";
import { garmentCategories, layeredAttributes } from "../garments";
import { EXTRACTED_TEXT_MAX } from "../products";
import { rowIdSchema } from "../../ids";
import { textUpTo } from "../../sized";

/**
The link as pasted: whether it is one is the read's to say.
*/
export function linkReadBodySchema() {
  return z.strictObject({ url: z.string().max(MAX_PRODUCT_LINK_LENGTH) });
}

/**
What a link fills on the add form, each left out when nothing says.
*/
export function linkValuesSchema() {
  const text = textUpTo(EXTRACTED_TEXT_MAX).optional();
  return z.strictObject({
    name: text,
    brand: text,
    category: z.enum(garmentCategories).optional(),
    type: z.enum(allGarmentTypes).optional(),
    ...layeredAttributes,
  });
}

/**
 * A read's id. The migration that made the catalogue's links gave each a
 * hex id, so it is not always a ULID.
 */
export function linkReadIdSchema() {
  return rowIdSchema;
}

/**
 * A read: `pending` while it may still fill more, `filled` when it has
 * something to show, `missed` when it has nothing and will not.
 */
export function apiLinkReadSchema() {
  return z.strictObject({
    readId: linkReadIdSchema(),
    state: z.enum(["pending", "filled", "missed"]),
    values: linkValuesSchema(),
  });
}
