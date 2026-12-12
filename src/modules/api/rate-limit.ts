/**
 * The read API's per-token ceiling (design 130 §Cost controls, design 346
 * gate step 7): `READ_API_LIMITER`, 60 requests a minute, asked after the
 * gate and keyed by the token's id, never by an address. Its counts are
 * per Cloudflare location and approximate, which is fine for a ceiling.
 * The binding's one reader (`test/bindings-conformance.test.ts`).
 */
import { env } from "../../env";

/**
Whether `tokenId` may make one more request this minute.
*/
export async function isWithinReadLimit(
  tokenId: string,
  limiter: RateLimit = env.READ_API_LIMITER,
): Promise<boolean> {
  const { success } = await limiter.limit({ key: tokenId });
  return success;
}
