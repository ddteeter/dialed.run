import type { PurgeTags } from "../src/lib/cache-tags";
import { Uncounted } from "../src/modules/ops/limits";
import { purgePublicPages as uncountedPurge } from "../src/modules/ops/public-web";

/**
 * The Worker's own purge, uncounted as an operator's, for a test that
 * needs a real purge and is not about how a purge is counted
 * (`test/ops/edge-purge.test.ts` is). Under vitest's workerd there is no
 * Workers Caching, so it purges nothing and syncs the public photos.
 *
 * Its receipt is built on each call, never at module scope, where Stryker
 * would count the receipt's own code as static (design 283).
 */
export const purgePublicPages: PurgeTags = (tags) => {
  uncountedPurge(new Uncounted("operator"))(tags);
};
