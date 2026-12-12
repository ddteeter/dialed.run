/**
 * Email sign-in's tries per typed address (owner, 2026-11-15): ten in
 * fifteen minutes (`SIGN_IN_TRIES`), counted in `rate_limits` under
 * `sign-in`.
 *
 * **Every try is counted before the password is checked**, and a sign-in
 * that works clears the count, so what is left is the wrong ones. The
 * count is one upsert, so two tries at once cannot both read nine. Past
 * the limit even the right password is refused until the window ends:
 * the answer cannot depend on the password without saying which one was
 * right.
 *
 * **An address with no account is counted the same way**, and refused the
 * same way, so the limit says nothing about which addresses have one.
 */
import { BASE_ERROR_CODES } from "better-auth";
import { APIError, type createAuthMiddleware } from "better-auth/api";
import type { drizzle } from "drizzle-orm/d1";
import { z } from "zod";

import { signInLimitedCode } from "../../lib/contracts/access";
import { textUpTo } from "../../lib/sized";
import { claimSignInTry, forgetSignInTries } from "../ops/limits";

type Db = ReturnType<typeof drizzle>;
type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
Better Auth's email sign-in, as its hooks name it.
*/
export const SIGN_IN_EMAIL_PATH = "/sign-in/email";

/**
The longest address there is (RFC 5321's path limit, less its brackets).
*/
export const ADDRESS_MAX = 254;

/**
A sign-in's body, with the typed address: one of at most `ADDRESS_MAX`.
*/
const signInBody = z.object({
  email: textUpTo(ADDRESS_MAX).check(z.email()),
});

/**
 * A sign-in's body, parsed; nothing on any other path.
 */
function signInBodyOf(ctx: HookContext) {
  return ctx.path === SIGN_IN_EMAIL_PATH
    ? signInBody.safeParse(ctx.body)
    : undefined;
}

/**
 * Whether a refused body had no text where the address goes. That one is
 * Better Auth's to refuse; it signs nobody in, so there is nothing to
 * count.
 */
function hasNoTypedText(error: z.ZodError): boolean {
  return error.issues.map((issue) => issue.code).includes("invalid_type");
}

/**
 * Count the try, or refuse it: 429 with `signInLimitedCode()` and
 * `until`, which the log-in band turns into the owner's sentence.
 *
 * Only an address is counted: a typed string that is not one, or is
 * longer than `ADDRESS_MAX`, is answered 400 `INVALID_EMAIL` here, as
 * Better Auth answers a malformed one, and counts nothing.
 */
export async function countSignInTry(db: Db, ctx: HookContext): Promise<void> {
  const body = signInBodyOf(ctx);
  if (body === undefined) return;
  if (!body.success) {
    if (hasNoTypedText(body.error)) return;
    throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_EMAIL);
  }
  const claim = await claimSignInTry(db, body.data.email);
  if (claim.isAllowed) return;
  throw new APIError("TOO_MANY_REQUESTS", {
    code: signInLimitedCode(),
    until: claim.until,
  });
}

/**
A sign-in that made a session clears the address's count.
*/
export async function clearSignInTries(
  db: Db,
  ctx: HookContext,
): Promise<void> {
  const body = signInBodyOf(ctx);
  if (body?.success !== true || !ctx.context.newSession) return;
  await forgetSignInTries(db, body.data.email);
}
