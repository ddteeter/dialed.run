/**
 * The tokens the reset email names as still working (design 346; Round
 * 70 #411.8): a reset signs every session out and revokes no token. The
 * auth instance hands this read to `account`'s `authMail`, so `account`
 * imports nothing of auth's.
 */
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";

import { apiTokens } from "../../../db/schema-core";
import { primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import { API_TOKENS_HELD_MAX } from "../../../lib/contracts/api-tokens";
import type { StillWorkingToken } from "../../../lib/contracts/email";
import { nowSeconds } from "../../../lib/now";
import { homeZoneOnly } from "../../notifications";
import { usedDay } from "./components/token-words";
import { viewOf, VIEW_COLUMNS } from "./view";

/**
 * The runner's tokens that still work, newest first: unrevoked, and not
 * past their expiry. Each with the day it was last used, on the runner's
 * clock.
 */
export async function stillWorkingTokens(
  db: PrimaryCoreDb,
  userId: string,
  now = nowSeconds(),
): Promise<StillWorkingToken[]> {
  const { homeZone } = await homeZoneOnly(db, userId);
  const working = or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now));
  const rows = await db
    .select(VIEW_COLUMNS)
    .from(apiTokens)
    .where(
      and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), working),
    )
    .orderBy(desc(apiTokens.createdAt), desc(apiTokens.id))
    .limit(API_TOKENS_HELD_MAX);
  return rows.map((row) => {
    const token = viewOf(row);
    const usedOn = usedDay(token, homeZone, now);
    return {
      tokenId: token.id,
      name: token.name,
      scope: token.scope,
      ...(usedOn !== undefined && { usedOn }),
    };
  });
}

/**
 * The reset email's list as the auth instance asks for it: by the
 * runner's id alone, on the primary.
 */
export function stillWorkingTokensOnPrimary(
  userId: string,
): Promise<StillWorkingToken[]> {
  return stillWorkingTokens(primaryCoreDb(), userId);
}
