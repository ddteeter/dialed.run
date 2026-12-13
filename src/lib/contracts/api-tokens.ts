/**
 * A read token's own words (design 346 §Tokens): what a runner names it,
 * what it may read, when it stops, and how many a runner may hold. Here,
 * not in `modules/auth`, so Settings' form reads the same rules the
 * server parses with. Its schemas are built on call, never cached, as the
 * account forms' are (design 363, #570).
 */
import { z } from "zod";

import { withoutHiddenControls } from "./common";
import { accountDeletionInput, accountDeletionSchema } from "./garments";

/**
 * What a token may read, fixed when it is made: `everything` the runner's
 * closet holds, or `shared_and_public`, only what they already show other
 * runners. The first is the default.
 */
/**
 * What every read token's text begins with (design 346 §Tokens): the
 * token module mints and parses by it, and the API's frame refuses a
 * value that begins with it on a row that takes a session (design 370).
 */
export const API_TOKEN_PREFIX = "drn_";

export const apiTokenScopes = ["everything", "shared_and_public"] as const;

export type ApiTokenScope = (typeof apiTokenScopes)[number];

/**
 * Each scope's words (Round 70 #411.2 and .5; owner, 2026-12-06): its
 * name and hint in the create sheet, and the mono word a row and the
 * shown-once line carry. The email and the recovery lists say its name.
 */
export const API_TOKEN_SCOPE_WORDS = {
  everything: {
    label: "Everything",
    hint: "All your runs, kit and closet, private runs included.",
    short: "EVERYTHING",
  },
  shared_and_public: {
    label: "Shared and public only",
    hint: "Only runs you’ve shared or made public, and the pieces on them. No run titles.",
    short: "SHARED ONLY",
  },
} as const satisfies Record<
  ApiTokenScope,
  { label: string; hint: string; short: string }
>;

/**
The longest name a token may carry.
*/
export const API_TOKEN_NAME_MAX = 40;

/**
 * The name's refusals: Round 30 #6c's for an empty one, and a placeholder
 * (design 346) for one too long, which the field's own limit makes rare.
 */
export const API_TOKEN_NAME_MISSING =
  "Name the token so you can tell it apart.";
const API_TOKEN_NAME_TOO_LONG = `Keep the name to ${String(API_TOKEN_NAME_MAX)} characters.`;
/**
 * A placeholder too (design 346): a name with a control character in it,
 * a line break or a NUL, which the one-line field cannot type, so only a
 * hand-made request meets it.
 */
const API_TOKEN_NAME_CONTROL = "Keep the name on one line.";

/**
 * A C0 or C1 control: the name is printed in the email, the list and the
 * export, and none of them has a use for one.
 */
const CONTROL = /\p{Cc}/u;

/**
 * How many unrevoked tokens one runner may hold, and how many they may
 * make in a day (`api-token-runner`).
 */
export const API_TOKENS_HELD_MAX = 10;
export const API_TOKENS_MADE_PER_DAY = 10;

/**
 * How long the emailed link that lets an account with no password make a
 * token works (owner, 2026-12-13: "It works once, within the hour").
 */
export const TOKEN_LINK_TTL_S = 60 * 60;

/**
 * The longest emailed link token Create reads: `token.`, a ULID, `.` and
 * 43 characters of secret, with room to spare.
 */
const TOKEN_LINK_MAX = 128;

/**
 * What Create sends: a name, trimmed, of 1 to 40 characters (shown in
 * Settings, the email and the export, and never a secret); the scope;
 * the last day it works, a calendar date the server holds to after today
 * in the runner's zone, or none; and the proof, the current password for
 * an account that has one, or the emailed link for an account with none.
 * `idempotencyKey` is law 8b's, minted when the sheet opens.
 */
function apiTokenCreateShape() {
  return z.object({
    name: z
      .string()
      .overwrite(withoutHiddenControls)
      .trim()
      .refine((name) => !CONTROL.test(name), API_TOKEN_NAME_CONTROL)
      .min(1, API_TOKEN_NAME_MISSING)
      .max(API_TOKEN_NAME_MAX, API_TOKEN_NAME_TOO_LONG),
    scope: z.enum(apiTokenScopes).default("everything"),
    expiresOn: z.iso.date().optional(),
    currentPassword: accountDeletionInput().shape.currentPassword,
    link: z.string().min(1).max(TOKEN_LINK_MAX).optional(),
    idempotencyKey: z.string().min(1).max(64),
  });
}

/**
 * Create's input as the server parses it: one proof at most, never both
 * a password and a link. An account sends the one it proves with.
 */
export function apiTokenCreateInput() {
  return apiTokenCreateShape().refine(
    ({ currentPassword, link }) =>
      currentPassword === undefined || link === undefined,
    "Send one proof.",
  );
}

/**
 * API tokens' search as its loader reads it: the emailed link, a string
 * of a link token's length, or none. Anything else reads as none.
 */
export function tokenLinkInput() {
  return z.object({
    link: z.string().min(1).max(TOKEN_LINK_MAX).optional().catch(undefined),
  });
}

/**
One token, by id: Revoke's input.
*/
export function apiTokenIdInput() {
  return z.object({ tokenId: z.string().min(1).max(64) });
}

/**
 * Create's sheet, before the press's key and the link the page holds: an
 * empty date field is no expiry.
 */
function apiTokenForm() {
  return apiTokenCreateShape()
    .omit({ idempotencyKey: true, link: true })
    .extend({
      expiresOn: z
        .union([z.literal(""), z.iso.date()])
        .transform((day) => (day === "" ? undefined : day)),
    });
}

/**
 * The sheet for an account with no password, opened by its emailed link,
 * which is the proof: no password field.
 */
export function apiTokenFormWithLink() {
  return apiTokenForm().omit({ currentPassword: true });
}

/**
 * The sheet for an account with a password, which proves itself with it,
 * as Delete account does.
 */
export function apiTokenFormWithPassword() {
  return apiTokenForm().extend({
    currentPassword: accountDeletionSchema().shape.currentPassword,
  });
}

/**
 * The recovery lists' words (Round 70 #411.8; owner, 2026-12-06): after
 * Change password, beside Sign out everywhere, and in the reset email,
 * which adds `emailAfter`. A password change revokes no token, so these
 * say which still read the runner's runs.
 */
export const RECOVERY_WORDS = {
  heading: "Tokens that still work",
  lead: "These keep reading your runs. Revoke any you don’t know.",
  emailAfter: "Revoke them in Settings › Account › API tokens.",
} as const;

/**
 * A token as a recovery list names it (owner, 2026-12-13): fixed words
 * first, then its name, quoted as `api_token_created` quotes it (a
 * runner chose it, so a name that reads as an instruction reads as a
 * name), what it reads, and when it was last used. "Read token
 * “BigLongRun build” · Shared and public only · used Oct 2", or "· used
 * never".
 */
export function recoveryRowWords(
  name: string,
  scope: ApiTokenScope,
  usedOn: string | undefined,
): string {
  const used = usedOn === undefined ? "used never" : `used ${usedOn}`;
  return `Read token “${name}” · ${API_TOKEN_SCOPE_WORDS[scope].label} · ${used}`;
}
