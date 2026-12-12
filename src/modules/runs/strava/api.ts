/**
 * All Strava HTTP behind one seam (design doc 102). `createStravaApi` is
 * the only thing that touches the network, so the OAuth logic in
 * ./oauth.ts is fully unit-testable against a hand-rolled `StravaApi`
 * fake. Every outbound fetch gets a timeout and a zod parse (resilience
 * law 4) — a slow or malformed upstream must never wedge a request.
 *
 * **Two calls, and neither needs a live access token** (task 127). We
 * never read activity data, so the only thing a stored grant is ever used
 * for is revoking it, and `/oauth/revoke` accepts the refresh token. The
 * refresh grant this file used to make had no production caller (finding
 * 0.1) and now has no reason to exist.
 */
import { z } from "zod";

import { readCappedText } from "../../../lib/read-capped";
import { PROVIDER_ID_MAX, textUpTo } from "../../../lib/sized";
import { spendReceipt, type Receipt } from "../../ops/limits";

export interface StravaConfig {
  clientId: string;
  clientSecret: string;
}

/**
 * What a code exchange keeps (D-54): the athlete, and the refresh token a
 * later revoke needs. Strava also returns an access token and its expiry;
 * neither is read, so neither leaves this file.
 */
export interface ExchangedTokens {
  athleteId: string;
  refreshToken: string;
}

/**
What one code exchange takes: a count of the runner's exchanges this hour.
*/
export type ExchangeReceipt = Receipt<"strava-connect-runner">;

export interface StravaApi {
  exchangeCode(
    receipt: ExchangeReceipt,
    code: string,
  ): Promise<ExchangedTokens>;
  /**
   * Revoke a grant through `POST /oauth/revoke` (STR-5), with its refresh
   * token. Strava: "Revoking a refresh token will also revoke any
   * associated access tokens", and it answers 200 "whether or not the token
   * was found" — so a grant that is already dead settles exactly as a live
   * one does.
   */
  revoke(refreshToken: string): Promise<void>;
}

const TOKEN_URL = "https://www.strava.com/oauth/token";
/**
 * The successor to `/oauth/deauthorize`, which Strava stops supporting on
 * 1 June 2027. Authenticated with HTTP Basic client credentials.
 */
const REVOKE_URL = "https://www.strava.com/oauth/revoke";
const FETCH_TIMEOUT_MS = 10_000;

/**
 * The most of an answer that is read: sixty-four kilobytes, many times an
 * exchange's tokens and athlete, or a refusal's message and errors.
 */
export const ANSWER_MAX_BYTES = 65_536;

/**
 * The longest refresh token kept, a hundred times Strava's forty
 * characters, and the longest message read from a refusal.
 */
export const REFRESH_TOKEN_MAX = 4096;
export const REFUSAL_MAX = 2000;

const exchangeResponseSchema = z.object({
  refresh_token: textUpTo(REFRESH_TOKEN_MAX).min(1),
  // Positive, as a webhook's ids are: an id no event can name would be a
  // connection nobody could revoke from Strava's side.
  athlete: z.object({ id: z.number().int().positive().lte(PROVIDER_ID_MAX) }),
});

/**
 * A refusal body, as far as we read one: Strava's errors carry a
 * `message`, and nothing else in them is needed.
 */
const refusalSchema = z.object({ message: textUpTo(REFUSAL_MAX) });

export class StravaApiError extends Error {
  /**
   * What Strava answered, or undefined when the failure was ours — a body
   * we could not read.
   */
  readonly status: number | undefined;

  /**
   * The refusal's own `message`, when it sent one.
   */
  readonly refusal: string | undefined;

  constructor(message: string, status?: number, refusal?: string) {
    super(message);
    this.name = "StravaApiError";
    this.status = status;
    this.refusal = refusal;
  }
}

/**
A refusal with Strava's status, and its own `message` when one was read.
*/
function refusalOf(response: Response, message?: string): StravaApiError {
  return new StravaApiError(
    `Strava responded ${String(response.status)}`,
    response.status,
    message,
  );
}

/**
 * A refusal's body, read as JSON only when it says it is JSON. A refusal is
 * not promised to be JSON — a proxy's 502 is HTML — and one that is not is
 * still a refusal, with no message of its own. So is one longer than
 * `ANSWER_MAX_BYTES`, which is read no further.
 */
async function refusalBody(response: Response): Promise<unknown> {
  const isJson =
    response.headers.get("content-type")?.includes("json") === true;
  if (!isJson) return undefined;
  const body = await readCappedText(response, ANSWER_MAX_BYTES, () =>
    refusalOf(response),
  );
  return JSON.parse(body);
}

/**
 * A refused response as an error, keeping Strava's own `message` when the
 * body has one.
 */
async function refusedBy(response: Response): Promise<StravaApiError> {
  const parsed = refusalSchema.safeParse(await refusalBody(response));
  return refusalOf(response, parsed.success ? parsed.data.message : undefined);
}

async function post(
  url: string,
  body: Record<string, string>,
  headers: Record<string, string>,
): Promise<Response> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw await refusedBy(response);
  return response;
}

/**
 * The configured Strava credentials, or `undefined` when the deployment
 * has none.
 *
 * Here rather than inline in ./api-from-env because that file reads
 * bindings, and a test inside the isolate cannot change a binding: the
 * decision would only ever run with both values unset. Half a credential
 * is a misconfiguration that fails at the OAuth redirect rather than at
 * boot, so both directions are worth pinning.
 */
export function stravaConfigFrom(
  clientId: string | undefined,
  clientSecret: string | undefined,
): StravaConfig | undefined {
  return clientId === undefined || clientSecret === undefined
    ? undefined
    : { clientId, clientSecret };
}

/**
 * HTTP Basic credentials for the app — how `/oauth/revoke` authenticates
 * its caller, where the token endpoint takes the same pair in the form.
 */
function basicAuth(config: StravaConfig): string {
  const pair = `${config.clientId}:${config.clientSecret}`;
  return `Basic ${btoa(pair)}`;
}

export function createStravaApi(config: StravaConfig): StravaApi {
  return {
    async exchangeCode(receipt, code) {
      spendReceipt(receipt, "strava-connect-runner");
      const response = await post(
        TOKEN_URL,
        {
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code,
          grant_type: "authorization_code",
        },
        {},
      );
      const answer = await readCappedText(
        response,
        ANSWER_MAX_BYTES,
        (detail) => new StravaApiError(`Token-exchange response ${detail}.`),
      );
      const parsed = exchangeResponseSchema.safeParse(JSON.parse(answer));
      if (!parsed.success) {
        throw new StravaApiError("Malformed token-exchange response.");
      }
      return {
        athleteId: String(parsed.data.athlete.id),
        refreshToken: parsed.data.refresh_token,
      };
    },
    async revoke(refreshToken) {
      // The body is empty on success, and nothing in it is read.
      await post(
        REVOKE_URL,
        { token: refreshToken, token_type_hint: "refresh_token" },
        { authorization: basicAuth(config) },
      );
    },
  };
}
