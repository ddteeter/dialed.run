/**
 * The account module's server-function inputs, parsed at the trust
 * boundary (a route file may not declare a schema; see
 * `server-functions-are-glue`).
 */
import { z } from "zod";

import {
  accountDeletionInput,
  changeEmailSchema,
  requestAccessSchema,
  themeChoiceSchema,
  usernameInput,
  usernameSchema,
} from "../../lib/contracts";
import { turnstileTokenSchema } from "../../lib/contracts/access";
import { rowIdSchema } from "../../lib/ids";
import { COUNT_MAX } from "../../lib/sized";
import { seenRevisionSchema, seenTimeSchema } from "../../lib/seen-revision";

/**
 * Au4's Resend and the nag's: the address the link goes to. Parsed loosely
 * — an address that is not one simply has no account, and the answer is
 * the same.
 */
export const resendInput = z.object({ email: z.string().max(320) });

/**
 * The confirm link's token, as it arrived in the search — the page's own
 * parse, so a mangled link reaches the server as no token and lands on
 * "That link has run out".
 */
export { tokenSearch as confirmInput } from "./route-decisions";

/**
 * The confirm landing's form: one button and no fields. The token rides
 * in the server function's input, not the form.
 */
export const confirmLinkForm = z.object({});

/**
 * An access request's confirm (owner, 2026-11-21): the link's token, which
 * the landing's one button sends. A token is 64 hex characters; anything
 * else matches no ask.
 */
export const accessConfirmInput = z.object({
  token: z.string().min(1).max(128),
});

/**
 * D7's New code (undrawn beyond "a label, a uses limit"): the label names
 * who it is for, and the limit is a whole number from 1 to 100.
 */
const USES_MESSAGE = "Use a whole number from 1 to 100.";
export const newInviteSchema = z.object({
  label: z.string().max(60, "Keep the label under 60 characters."),
  maxUses: z.coerce
    .number(USES_MESSAGE)
    .int(USES_MESSAGE)
    .min(1, USES_MESSAGE)
    .max(100, USES_MESSAGE),
});

/**
 * A user-initiated create's key (law 8b), minted when the control mounts
 * and resent on a retry of that press. One field, so the creates here
 * cannot disagree about what a key is.
 */
const idempotentPress = z.object({
  idempotencyKey: z.string().min(1).max(64),
});

export const newInviteInput = newInviteSchema.extend(idempotentPress.shape);

/**
 * Au5's request as the server takes it: the form's fields, the Turnstile
 * token the widget handed the form, and the form's key (#1280).
 */
export function requestAccessInput() {
  return requestAccessSchema().extend({
    turnstileToken: turnstileTokenSchema,
    ...idempotentPress.shape,
  });
}

/**
 * ACC-8's change as the server takes it: the form's fields and the press's
 * key (law 8b, #1408), so a late duplicate sends no second link over a
 * later request's.
 */
export function changeEmailPress() {
  return changeEmailSchema().extend(idempotentPress.shape);
}

/**
 * ACC-9's Delete my account as the server takes it: the sheet's field and
 * the press's key (law 8b, #1409), so a late copy after Keep schedules
 * nothing.
 */
export function accountDeletionPress() {
  return accountDeletionInput().extend(idempotentPress.shape);
}

/**
One request or one code, by id — D7's row actions.
*/
export const deskRowInput = z.object({ id: rowIdSchema });

/**
 * D7's Send invite and Decline: the request, and when it was last asked
 * as the list showed it, so a late duplicate after the address asked
 * again is refused (#1406).
 */
export const shownRequestInput = deskRowInput.extend({
  updatedAt: seenTimeSchema,
});

/**
 * D7's Revoke and its Undo (#1347, #1406, #1418): the code, and its
 * revision. Revoke sends the one the list showed; Undo the one its revoke
 * answered. A late duplicate finds a newer one and changes nothing.
 */
export const codeRevisionInput = deskRowInput.extend({
  revision: seenRevisionSchema,
});

/**
 * Which legal text a page reads (ACC-13): `/privacy`, `/terms` and
 * `/copyright`, each a file in `docs/legal/`.
 */
const legalSlugSchema = z.enum(["privacy", "terms", "copyright"]);
export type LegalSlug = z.infer<typeof legalSlugSchema>;
export const legalPageInput = z.object({ slug: legalSlugSchema });

/**
 * The terms prompt's Accept (ACC-6): the version the page showed, which
 * the server records only while it is still the current one.
 */
export const acceptTermsInput = z.object({
  version: z.number().int().positive().lte(COUNT_MAX),
});

/**
 * "Get a copy" (ACC-10): the press's key, minted when the row mounts and
 * resent on a retry of that press (law 8b).
 */
export const exportRequestInput = idempotentPress;

/**
U1 › Display › Theme's save (R48·133).
*/
export const themeInput = z.object({ theme: themeChoiceSchema });

/**
 * A handle claim as O0 and Settings › Username send it (#1408): the
 * handle typed, and the handle the page showed the runner holding, left
 * out when it showed none (a first pick). A late duplicate from a tab
 * whose handle has changed since takes nothing back.
 */
export function claimUsernamePress() {
  return usernameInput().extend({
    shown: usernameSchema().optional(),
    ...idempotentPress.shape,
  });
}

/**
 * O0's Keep (#1408): the placeholder the page showed. Each rename mints a
 * new one, so a late Keep after a second rename clears nothing.
 */
export function keepPlaceholderInput() {
  return z.object({ shown: usernameSchema() });
}

/**
 * Keep my account (#1408): the day the request the page showed ends, which
 * the Keep is held to. A runner who kept it and asked again has a new one.
 */
export const keepMyAccountInput = z.object({ purgeAfter: seenTimeSchema });
