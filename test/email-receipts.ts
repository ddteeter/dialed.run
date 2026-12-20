import { drizzle } from "drizzle-orm/d1";

import { env } from "../src/env";
import type { RateLimitKind } from "../src/lib/contracts/rate-limits";
import { newUlid } from "../src/lib/ids";
import { countWithin, forgetRateLimit } from "../src/modules/ops/limits";
import type { Counted } from "../src/modules/ops/limits/rate-limit";

/**
 * A real count of `kind`, for a test that builds an email its row says is
 * counted so (`countedBy`), where the test is about the email and not the
 * count. A fresh subject's first count is within any limit; its row is
 * forgotten once counted, so a test that reads `rate_limits` sees none.
 */
export async function countedFor<K extends RateLimitKind>(
  kind: K,
): Promise<Counted<K>> {
  const db = drizzle(env.DIALED_CORE);
  const subject = `receipt-for-a-test:${newUlid()}`;
  const receipt = await countWithin(db, kind, subject, 1, 60);
  await forgetRateLimit(db, kind, subject);
  if (receipt === undefined) throw new Error(`${kind} refused a first count`);
  return receipt;
}
