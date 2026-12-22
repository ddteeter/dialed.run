/**
 * Sign-in for the app (design 370 §A3): a new request to the API's own
 * auth instance, made here from what the row parsed, so nothing of the
 * caller's reaches Better Auth but the two fields sign-in takes.
 *
 * - **The path is fixed**, one of `FORWARDED_PATHS`, never one the caller
 *   named; no other Better Auth endpoint is reachable from the API's side.
 * - **The headers are a fixed list** (`FORWARDED_HEADERS`): the body's
 *   type, and `cf-connecting-ip` from the Worker's own inbound request,
 *   the one address auth's limiter keys on. No `Origin` and no cookie, so
 *   Better Auth's origin check has nothing to read.
 * - **The body is written again** from the parsed fields, never the
 *   caller's bytes.
 * - **Two things come back**: the `set-auth-token` header, the session's
 *   signed bearer, and the user, parsed out of Better Auth's answer and
 *   written in the contract's own shape. Its raw session token and every
 *   other member stay behind, and no `Set-Cookie` leaves.
 * - **A refusal is a catalog code**, by `refusalOf`'s table, which reads
 *   only the status and Better Auth's code. One it does not name throws,
 *   and the frame reports its class alone (`serve.ts`). A limit's
 *   refusal carries when to try again, as the limit that refused it says.
 * - **An answer that cannot be handed on leaves no session** (#2035):
 *   Better Auth has made the row by then, so it is ended before the throw.
 */
import { z } from "zod";

import type { apiSignedInSchema } from "../../lib/contracts/api-v1/auth";
import { ACCOUNT_CLOSED_CODE } from "../../lib/contracts/access";
import { ROW_ID_MAX } from "../../lib/ids";
import { nowSeconds } from "../../lib/now";
import { EMAIL_MAX_LENGTH, LAST_SECOND, textUpTo } from "../../lib/sized";
import { Refused, WithBearer, type ForwardRefusal } from "./answers";

/**
The Better Auth paths the API's side reaches, and nothing else.
*/
export const FORWARDED_PATHS = ["/sign-in/email"] as const;

export type ForwardedPath = (typeof FORWARDED_PATHS)[number];

/**
Every header a forwarded request carries.
*/
export const FORWARDED_HEADERS = ["content-type", "cf-connecting-ip"] as const;

/**
 * Where Better Auth's router answers on the instance's origin: its
 * default, which `createAuth` leaves as it is.
 */
const AUTH_BASE_PATH = "/api/auth";

/**
The API's instance, as the forwarder uses it.
*/
export interface ForwardTarget {
  readonly handler: (request: Request) => Promise<Response>;
  readonly options: { readonly baseURL?: string | undefined };
}

/**
What sign-in takes, parsed.
*/
interface Credentials {
  readonly email: string;
  readonly password: string;
}

/**
 * What the forwarder reads of a sign-in's answer: the user, and only the
 * members the contract carries on, each no longer than the contract takes.
 */
const upstreamSignedIn = z.object({
  user: z.object({
    // Neither empty, as `apiSignedInSchema` has them: an answer it would
    // refuse is refused here, where the session can still be ended.
    id: textUpTo(ROW_ID_MAX).min(1),
    email: textUpTo(EMAIL_MAX_LENGTH).min(1),
    emailVerified: z.boolean(),
  }),
});

/**
 * The session a sign-in's answer names, by its raw token: more than
 * twice the 32 characters Better Auth makes one of.
 */
const SESSION_TOKEN_MAX = 128;
const upstreamToken = z.object({ token: textUpTo(SESSION_TOKEN_MAX) });

/**
 * What it reads of a refusal: Better Auth's code, when it sent one. A code
 * longer than `REFUSAL_CODE_MAX` is none the table below names, so it is
 * read as no code at all.
 */
const REFUSAL_CODE_MAX = 64;
const upstreamRefusal = z.object({
  code: textUpTo(REFUSAL_CODE_MAX).optional(),
});

/**
 * A refusal's code by Better Auth's status and code. An unknown address,
 * a wrong password and an account whose purge has started share one
 * (`auth/leaving-gate.ts` answers with sign-in's own), and a ban's is
 * only reached once the password is right: the session is refused, not
 * the check.
 */
const BAD_CREDENTIALS_CODE = "INVALID_EMAIL_OR_PASSWORD";

const REFUSALS: Readonly<Record<string, ForwardRefusal>> = {
  [`401 ${BAD_CREDENTIALS_CODE}`]: "CREDENTIALS_REFUSED",
  [`403 ${ACCOUNT_CLOSED_CODE}`]: "ACCOUNT_UNAVAILABLE",
};

/**
 * The catalog's code for a refused sign-in, or `undefined` for one this
 * table does not know. Every 429 is the limit, Better Auth's per address
 * or the app's per account, whatever its body says.
 */
export function refusalOf(
  status: number,
  body: unknown,
): ForwardRefusal | undefined {
  if (status === 429) return "RATE_LIMITED";
  // No code reads as "undefined", which no refusal is keyed by.
  const code = upstreamRefusal.safeParse(body).data?.code;
  return REFUSALS[`${String(status)} ${String(code)}`];
}

/**
 * The most digits a wait is read to: past a day of seconds, and short of
 * a number no client could hold.
 */
const WAIT_DIGITS_MAX = 6;
const upstreamWait = z
  .string()
  .max(WAIT_DIGITS_MAX)
  .regex(/^\d+$/u)
  .transform(Number);
const upstreamUntil = z.object({ until: z.int().max(LAST_SECOND) });

/**
 * How many seconds until the limit that refused lets a try through:
 * Better Auth's per address says it in `X-Retry-After`, the app's per
 * account in its body's `until` (`auth/sign-in-limit.ts`). At least one,
 * and nothing when neither said.
 */
export function retryAfterOf(
  headers: Headers,
  body: unknown,
): number | undefined {
  const wait = upstreamWait.safeParse(headers.get("x-retry-after"));
  if (wait.success) return Math.max(1, wait.data);
  const limit = upstreamUntil.safeParse(body);
  return limit.success
    ? Math.max(1, limit.data.until - nowSeconds())
    : undefined;
}

/**
The request the API's instance is sent for `path`.
*/
export function forwardedRequest(
  target: ForwardTarget,
  path: ForwardedPath,
  credentials: Credentials,
  connectingIp: string | undefined,
): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (connectingIp !== undefined) headers.set("cf-connecting-ip", connectingIp);
  return new Request(
    new URL(`${AUTH_BASE_PATH}${path}`, target.options.baseURL),
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        email: credentials.email,
        password: credentials.password,
      }),
    },
  );
}

/**
 * `response`'s body as JSON, or `undefined` when it is none: a refusal
 * this table does not know then throws below, a known one does not care.
 */
async function bodyOf(response: Response): Promise<unknown> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Not JSON: `body` stays undefined.
  }
  return body;
}

/**
 * The raw token of the session an answer made: what comes before the
 * signature in its bearer, or the one its body names.
 */
function madeSession(bearer: string | null, body: unknown): string | undefined {
  return bearer === null
    ? upstreamToken.safeParse(body).data?.token
    : bearer.split(".", 1)[0];
}

/**
 * Signs `credentials` in through `target`: the user and the session's
 * bearer, or the catalog's refusal. Anything else throws, naming only
 * the status; a session it made that cannot be handed on is ended by
 * `endSession` first, by its raw token.
 */
export async function forwardSignIn(
  target: ForwardTarget,
  credentials: Credentials,
  connectingIp: string | undefined,
  endSession: (token: string) => Promise<void>,
): Promise<WithBearer | Refused> {
  const response = await target.handler(
    forwardedRequest(target, "/sign-in/email", credentials, connectingIp),
  );
  const body = await bodyOf(response);
  if (!response.ok) {
    const refusal = refusalOf(response.status, body);
    if (refusal === undefined) {
      throw new Error(`sign-in answered ${String(response.status)}`);
    }
    return refusal === "RATE_LIMITED"
      ? new Refused(refusal, retryAfterOf(response.headers, body))
      : new Refused(refusal);
  }
  const token = response.headers.get("set-auth-token");
  const signedIn = upstreamSignedIn.safeParse(body);
  if (token === null || !signedIn.success) {
    const made = madeSession(token, body);
    if (made !== undefined) await endSession(made);
    throw signedIn.error ?? new Error("sign-in answered no bearer");
  }
  const { user } = signedIn.data;
  const answered: z.input<ReturnType<typeof apiSignedInSchema>> = {
    user: {
      id: user.id,
      email: user.email,
      emailConfirmed: user.emailVerified,
    },
  };
  return new WithBearer(answered, token);
}
