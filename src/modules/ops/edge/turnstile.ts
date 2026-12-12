/**
 * Turnstile's server half (OPS-5, audit §3.6): is this token a real,
 * unspent challenge answer for our site? One `siteverify` call.
 *
 * **Fails closed, on every path.** A missing token, a missing secret, a
 * slow or unreachable upstream and a body that does not parse all refuse,
 * because the check exists to stop a script and a script is exactly what
 * benefits from a check that opens when it breaks. The cost is that a
 * Turnstile outage blocks sign-up; the shell below reports those so a
 * person finds out (law 6).
 *
 * The widget is `ui/Turnstile.tsx`. Placing both on sign-up and request
 * access is task 126's.
 */
import type { TurnstileAction } from "../../../lib/turnstile-actions";
import { z } from "zod";

import { env } from "../../../env";
import { readCappedText } from "../../../lib/read-capped";
import { listUpTo, textUpTo } from "../../../lib/sized";
import { siteverifyUrl } from "./siteverify";
import { captureException } from "../sentry";

/**
Law 4: every outbound fetch is bounded.
*/
const TIMEOUT_MS = 10_000;

/**
 * Cloudflare's documented cap on a token's length. Anything longer is not
 * a token, and is refused without spending a call on it.
 */
const MAX_TOKEN_LENGTH = 2048;

/**
 * The most the answer may weigh. Cloudflare's is a few hundred bytes;
 * past this it is not one, and is read no further.
 */
export const ANSWER_MAX_BYTES = 16_384;

/**
 * The most codes read, and the longest: Cloudflare names a handful, each
 * a few words joined by dashes.
 */
export const CODES_MAX = 32;
export const CODE_MAX = 128;

/**
The longest name a host has.
*/
export const HOSTNAME_MAX = 253;

/**
The longest action read: twice the longest a widget of ours is given.
*/
export const ACTION_MAX = 64;

/**
 * The part of the answer the decision reads. `success` is the verdict;
 * `error-codes` says why not (`timeout-or-duplicate` is an expired or
 * already-spent token, `invalid-input-response` a forged one).
 */
const siteverifySchema = z.object({
  success: z.boolean(),
  "error-codes": listUpTo(textUpTo(CODE_MAX), CODES_MAX).default([]),
  /**
   * The site the challenge was solved on. A token is proof for one site,
   * and a valid token solved somewhere else is not proof for this one.
   */
  hostname: textUpTo(HOSTNAME_MAX).optional(),
  /**
   * Set by Cloudflare when the secret is its always-pass test key, whose
   * answers always name `example.com`. Local dev and CI run on those keys.
   */
  metadata: z
    .object({ result_with_testing_key: z.boolean().optional() })
    .optional(),
  /**
   * The action the widget was rendered with (SA-L07): a token is proof
   * for one form, and a token solved on another is not proof for this one.
   */
  action: textUpTo(ACTION_MAX).optional(),
});

/**
Why a token was refused. The first four are ours, not the visitor's.
*/
export type TurnstileRefusal =
  | "missing-secret"
  | "unreachable"
  | "upstream-status"
  | "malformed-answer"
  | "missing-token"
  | "rejected"
  | "wrong-hostname"
  | "wrong-action";

export type TurnstileVerdict =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: TurnstileRefusal;
      /**
      Cloudflare's own codes, when it gave any.
      */
      readonly codes: readonly string[];
    };

function refuse(
  reason: TurnstileRefusal,
  codes: readonly string[] = [],
): TurnstileVerdict {
  return { ok: false, reason, codes };
}

/**
 * What a server function knows about the attempt: the token, the
 * visitor's address when it has one, the hostname the request came in
 * on, which the challenge must have been solved on too, and the form's
 * action, which it must have been solved for (`undefined`: a form whose
 * action this repo does not name, the marketing site's).
 */
export interface TurnstileAttempt {
  readonly token: string | undefined;
  readonly remoteIp: string | undefined;
  readonly hostname: string;
  readonly action: TurnstileAction | undefined;
}

/**
 * What Turnstile needs from a request: the address Cloudflare's edge saw
 * (a client cannot write `cf-connecting-ip`) and the host it came in on,
 * which the challenge must have been solved on. No request — Better
 * Auth's API called from the server — is no address and no host.
 */
export function turnstileAttempt(
  token: string | undefined,
  request: Request | undefined,
  action: TurnstileAction | undefined,
): TurnstileAttempt {
  return {
    token,
    remoteIp: request?.headers.get("cf-connecting-ip") ?? undefined,
    hostname: request === undefined ? "" : new URL(request.url).hostname,
    action,
  };
}

/**
 * The decision, with the secret and the fetch handed in, so a test can
 * reach every branch without a binding or the network.
 */
/**
 * Whether an attempt's token is one Cloudflare could accept. One
 * without is refused here, before anything is counted or sent.
 */
export function isCheckableToken(token: string | undefined): token is string {
  return (
    token !== undefined && token !== "" && token.length <= MAX_TOKEN_LENGTH
  );
}

export async function verifyTurnstile(
  secret: string | undefined,
  { token, remoteIp, hostname, action }: TurnstileAttempt,
  fetchImpl: typeof fetch = fetch,
  verifyUrl: string = siteverifyUrl(undefined, secret),
): Promise<TurnstileVerdict> {
  if (secret === undefined || secret === "") return refuse("missing-secret");
  if (!isCheckableToken(token)) return refuse("missing-token");
  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp !== undefined) body.set("remoteip", remoteIp);
  let response: Response;
  let payload: unknown;
  try {
    response = await fetchImpl(verifyUrl, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // Read inside the same `try`: a body that is not JSON at all, or one
    // past its limit, is as much "no answer" as a timeout. An error
    // status is read by nobody.
    payload = response.ok
      ? JSON.parse(await readCappedText(response, ANSWER_MAX_BYTES, Error))
      : undefined;
  } catch {
    return refuse("unreachable");
  }
  if (!response.ok) return refuse("upstream-status");
  const parsed = siteverifySchema.safeParse(payload);
  if (!parsed.success) return refuse("malformed-answer");
  const answer = parsed.data;
  if (!answer.success) return refuse("rejected", answer["error-codes"]);
  // The test keys' answers name `example.com` and no form, so they skip
  // both checks.
  if (answer.metadata?.result_with_testing_key === true) return { ok: true };
  if (answer.hostname !== hostname) return refuse("wrong-hostname");
  return action === undefined || answer.action === action
    ? { ok: true }
    : refuse("wrong-action");
}

/**
 * Refusals that are about us rather than the visitor: a person has to fix
 * the deployment or wait out Cloudflare, and nobody is told otherwise.
 */
const OUR_FAULT: ReadonlySet<TurnstileRefusal> = new Set([
  "missing-secret",
  "unreachable",
  "upstream-status",
  "malformed-answer",
]);

/**
 * The call a server function makes: the verdict against the deployed
 * secret, with our own failures sent to Sentry. Never the token or the
 * secret in the report (law 7) — the reason is enough to act on.
 */
export async function verifyTurnstileToken(
  attempt: TurnstileAttempt,
): Promise<TurnstileVerdict> {
  const verdict = await verifyTurnstile(
    env.TURNSTILE_SECRET_KEY,
    attempt,
    fetch,
    siteverifyUrl(env.TURNSTILE_VERIFY_ORIGIN, env.TURNSTILE_SECRET_KEY),
  );
  reportIfOurs(verdict);
  return verdict;
}

/**
Sends a refusal that is ours to Sentry; a visitor's is not an error.
*/
export function reportIfOurs(
  verdict: TurnstileVerdict,
  report: typeof captureException = captureException,
): void {
  if (verdict.ok || !OUR_FAULT.has(verdict.reason)) return;
  report(new Error(`turnstile verification failed: ${verdict.reason}`), {
    surface: "turnstile",
    reason: verdict.reason,
  });
}

/**
 * The widget's public site key, or `undefined` when none is configured —
 * in which case the widget renders nothing and verification refuses.
 */
export function turnstileSiteKey(): string | undefined {
  const key = env.TURNSTILE_SITE_KEY;
  return key === "" ? undefined : key;
}
