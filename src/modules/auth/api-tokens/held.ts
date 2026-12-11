/**
 * The tokens a runner holds (design 346 §Tokens): Settings' list, and
 * Revoke. A revoked token keeps its row, which is what lets the gate
 * answer `TOKEN_REVOKED`; the account purge removes it.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { apiTokens } from "../../../db/schema-core";
import { API_TOKENS_HELD_MAX } from "../../../lib/contracts/api-tokens";
import { nowSeconds } from "../../../lib/now";
import { viewOf, VIEW_COLUMNS, type ApiTokenView } from "./view";

type Db = ReturnType<typeof drizzle>;

/**
 * The runner's unrevoked tokens, newest first: at most
 * `API_TOKENS_HELD_MAX`, which Create holds them to. An expired one stays
 * until it is revoked; the list marks it.
 */
export async function apiTokensOf(
  db: Db,
  userId: string,
): Promise<ApiTokenView[]> {
  const rows = await db
    .select(VIEW_COLUMNS)
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
    .orderBy(desc(apiTokens.createdAt), desc(apiTokens.id))
    .limit(API_TOKENS_HELD_MAX);
  return rows.map((row) => viewOf(row));
}

export type RevokeResult = "revoked" | "not-found";

/**
 * Revoke one of the runner's tokens. One already revoked answers as
 * revoked and keeps its first time; another runner's, or none, is not
 * found, the same answer either way.
 */
export async function revokeApiToken(
  db: Db,
  userId: string,
  tokenId: string,
  now = nowSeconds(),
): Promise<RevokeResult> {
  const theirs = and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId));
  await db
    .update(apiTokens)
    .set({ revokedAt: now })
    .where(and(theirs, isNull(apiTokens.revokedAt)));
  const [held] = await db
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .where(theirs)
    .limit(1);
  return held === undefined ? "not-found" : "revoked";
}
