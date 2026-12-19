/**
 * The app's session operations (design 370 §A3): what sign-in takes and
 * answers, and what `GET /v1/session` answers. Strict at both ends: a
 * member none of these names is refused on the way in and never sent on
 * the way out, so nothing Better Auth adds to its own answer (the raw
 * session token among it) reaches the app by being passed through.
 */
import { z } from "zod";

import { ROW_ID_MAX } from "../../ids";
import { EMAIL_MAX_LENGTH, textUpTo } from "../../sized";
import { signInSchema } from "../garments";

/**
 * Sign-in's body: the web's log-in form's fields and rules, read from
 * its schema rather than written again, and nothing else.
 */
export function apiSignInBodySchema() {
  return z.strictObject(signInSchema().shape);
}

/**
 * Who a session is for, as the app reads it: an id Better Auth minted,
 * and an address no longer than any the app takes.
 */
const userShape = {
  id: textUpTo(ROW_ID_MAX).min(1),
  email: textUpTo(EMAIL_MAX_LENGTH).min(1),
  emailConfirmed: z.boolean(),
};

/**
 * Sign-in's answer: the runner it signed in. The session's bearer is the
 * `set-auth-token` header, never a member of the body.
 */
export function apiSignedInSchema() {
  return z.strictObject({ user: z.strictObject(userShape) });
}

/**
 * `GET /v1/session`'s answer: the runner the bearer is for, and whether
 * the account signs in with a password, as the web's account query says.
 */
export function apiSessionViewSchema() {
  return z.strictObject({
    user: z.strictObject({ ...userShape, hasPassword: z.boolean() }),
  });
}

/**
What sign-out answers: that it is done.
*/
export function apiSignedOutSchema() {
  return z.strictObject({ signedOut: z.literal(true) });
}
