/**
 * The API's session secret, or no instance at all (design 370 §A3).
 *
 * Each transport signs with its own key (owner, 2026-12-12), so a bearer
 * does not verify as the web's cookie, nor a cookie's value as a bearer;
 * and a read token's key is a third. A secret set to one of the other two
 * would leave two of the three on one key without anyone noticing, and
 * one too short to resist a guess is no key: either stops the API's
 * instance being built, as an unset one does. No message carries a value.
 */

/**
The least a session secret holds, in bytes.
*/
export const SESSION_SECRET_MIN_BYTES = 32;

/**
The other keys the API's may not be.
*/
export interface OtherSecrets {
  readonly web: string | undefined;
  readonly token: string | undefined;
}

export function apiSessionSecret(
  secret: string | undefined,
  others: OtherSecrets,
): string {
  if (secret === undefined) {
    throw new Error(
      "API_SESSION_SECRET is not set: the API's auth will not start",
    );
  }
  if (new TextEncoder().encode(secret).byteLength < SESSION_SECRET_MIN_BYTES) {
    throw new Error(
      "API_SESSION_SECRET is shorter than 32 bytes: the API's auth will not start",
    );
  }
  if (secret === others.web) {
    throw new Error(
      "API_SESSION_SECRET is BETTER_AUTH_SECRET: the API's auth will not start",
    );
  }
  if (secret === others.token) {
    throw new Error(
      "API_SESSION_SECRET is API_TOKEN_SECRET: the API's auth will not start",
    );
  }
  return secret;
}
