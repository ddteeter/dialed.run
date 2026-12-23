/**
 * The signed-in runner's address (design 378), for the web's screens that
 * ask whether it is confirmed and the app's `/v1/account`.
 */
import type { drizzle } from "drizzle-orm/d1";

import { addressView, signedInView, type AddressView } from "../data";

type Db = ReturnType<typeof drizzle>;

/**
 * The signed-in runner's address alone, for the screens that only need
 * to know whether it is confirmed — no read of the `account` table they
 * would throw away.
 */
export async function ownAddressView(
  db: Db,
  userId: string,
): Promise<AddressView> {
  return signedInView(await addressView(db, userId));
}
