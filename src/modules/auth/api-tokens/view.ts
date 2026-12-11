/**
 * A token as its runner sees it (design 346 §Tokens): never its value or
 * its hash. Settings' list, Create's answer and the export read this.
 */
import { apiTokens } from "../../../db/schema-core";
import type { ApiTokenScope } from "../../../lib/contracts/api-tokens";

export interface ApiTokenView {
  readonly id: string;
  readonly name: string;
  readonly scope: ApiTokenScope;
  readonly createdAt: number;
  /**
  Absent for a token never used.
  */
  readonly lastUsedAt?: number | undefined;
  /**
  Absent for a token that never expires.
  */
  readonly expiresAt?: number | undefined;
}

/**
The columns a view is read from.
*/
export const VIEW_COLUMNS = {
  id: apiTokens.id,
  name: apiTokens.name,
  scope: apiTokens.scope,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
  expiresAt: apiTokens.expiresAt,
};

type ViewRow = Readonly<
  Omit<ApiTokenView, "lastUsedAt" | "expiresAt"> & {
    lastUsedAt: number | null;
    expiresAt: number | null;
  }
>;

/**
A row read through `VIEW_COLUMNS`, its empty times absent.
*/
export function viewOf(row: ViewRow): ApiTokenView {
  return {
    ...row,
    lastUsedAt: row.lastUsedAt ?? undefined,
    expiresAt: row.expiresAt ?? undefined,
  };
}
