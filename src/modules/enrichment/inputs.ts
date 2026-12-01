/**
 * The server functions' input contracts, kept out of `functions.ts` so a
 * test can import them (`functions.ts` pulls TanStack Start's virtual
 * entries).
 */
import { z } from "zod";

import { MAX_PRODUCT_LINK_LENGTH } from "../../lib/contracts";
import { rowIdSchema } from "../../lib/ids";

/**
 * A pasted link (design 318). Bounded here as a link is anywhere; whether
 * it is a link at all is `readProductLink`'s answer, which F says as
 * `not-a-link` rather than as a refused request.
 */
export const readLinkInput = z.object({
  url: z.string().max(MAX_PRODUCT_LINK_LENGTH),
});

/**
F's poll of a read it started, and a draft's.
*/
export const linkReadInput = z.object({ readId: rowIdSchema });
