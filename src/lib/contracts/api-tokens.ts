/**
 * A read token's own words (design 346 §Tokens): what a runner names it,
 * what it may read, when it stops, and how many a runner may hold. Here,
 * not in `modules/auth`, so Settings' form reads the same rules the
 * server parses with.
 */
import { z } from "zod";

import { accountDeletionInput } from "./garments";

/**
 * What a token may read, fixed when it is made: `everything` the runner's
 * closet holds, or `shared_and_public`, only what they already show other
 * runners. The first is the default.
 */
export const apiTokenScopes = ["everything", "shared_and_public"] as const;

export type ApiTokenScope = (typeof apiTokenScopes)[number];

/**
 * Each scope's name in Settings, and what it reads as a sentence's end
 * (the email's "A token that can read … was created"). Placeholders
 * (design 346: the boards give no words for scope).
 */
export const API_TOKEN_SCOPE_WORDS = {
  everything: { label: "Everything", reads: "everything in your account" },
  shared_and_public: {
    label: "Shared and public only",
    reads: "only what you share",
  },
} as const satisfies Record<ApiTokenScope, { label: string; reads: string }>;

/**
The longest name a token may carry.
*/
export const API_TOKEN_NAME_MAX = 40;

/**
 * How many unrevoked tokens one runner may hold, and how many they may
 * make in a day (`api-token-runner`).
 */
export const API_TOKENS_HELD_MAX = 10;
export const API_TOKENS_MADE_PER_DAY = 10;

/**
 * What Create sends: a name, trimmed, of 1 to 40 characters (shown in
 * Settings, the email and the export, and never a secret); the scope;
 * the last day it works, a calendar date the server holds to after today
 * in the runner's zone, or none; and the proof, the current password for
 * an account that has one. `idempotencyKey` is law 8b's, minted when the
 * sheet opens.
 */
export const apiTokenCreateInput = z.object({
  name: z.string().trim().min(1).max(API_TOKEN_NAME_MAX),
  scope: z.enum(apiTokenScopes).default("everything"),
  expiresOn: z.iso.date().optional(),
  currentPassword: accountDeletionInput.shape.currentPassword,
  idempotencyKey: z.string().min(1).max(64),
});

/**
One token, by id: Revoke's input.
*/
export const apiTokenIdInput = z.object({ tokenId: z.string().min(1).max(64) });
