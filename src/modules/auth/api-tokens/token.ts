/**
 * A read token's text (design 346 §Tokens): `drn_`, then base64url of 32
 * random bytes, then base64url of their HMAC-SHA-256 under
 * `API_TOKEN_SECRET`. The signature lets the gate refuse a malformed or
 * forged token before any database read. Only the token's SHA-256 is
 * stored, the hash `lib/confirm-token.ts` computes.
 */
import { API_TOKEN_PREFIX as PREFIX } from "../../../lib/contracts/api-tokens";
import { confirmTokenHash } from "../../../lib/confirm-token";
import { hmacKey } from "../../../lib/hmac-key";

/**
 * Base64url of 32 bytes, unpadded: 43 characters.
 */
const PART = 43;

/**
 * One part as `base64Url` writes it. 43 characters carry 258 bits and 32
 * bytes are 256, so the last character's low two bits are always zero:
 * it is one of these sixteen, and a token has the one spelling its
 * maker wrote (`atob` alone would read the two bits past).
 */
const CANONICAL = `[A-Za-z0-9_-]{${String(PART - 1)}}[AEIMQUYcgkosw048]`;

/**
 * No `u` flag, as `usernameShape` has none: the class is pure ASCII and
 * the pattern has no `.`, `\p{}` or `i`, so the flag changes no match,
 * and an inert argument is a mutant no input can kill.
 */
const SHAPE = new RegExp(`^${PREFIX}${CANONICAL}${CANONICAL}$`);

/**
 * An `Authorization` header's whole shape: the scheme, one space, and a
 * token of `SHAPE`, which it captures.
 */
const BEARER = new RegExp(`^Bearer (${PREFIX}${CANONICAL}${CANONICAL})$`);

function base64Url(bytes: Uint8Array): string {
  // 32 bytes are 44 base64 characters, the last of them padding.
  return btoa(String.fromCodePoint(...bytes))
    .slice(0, PART)
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}

function bytesOf(part: string): Uint8Array<ArrayBuffer> {
  const binary = atob(part.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
}

/**
 * A new token, and the hash its row keeps in its place.
 */
export async function mintApiToken(
  secret: string,
): Promise<{ token: string; hash: string }> {
  const body = crypto.getRandomValues(new Uint8Array(32));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret, ["sign"]),
    body,
  );
  const token = `${PREFIX}${base64Url(body)}${base64Url(new Uint8Array(signature))}`;
  return { token, hash: await confirmTokenHash(token) };
}

/**
 * Whether a token already known to have its shape carries a signature
 * made with `secret`.
 */
async function hasValidSignature(
  token: string,
  secret: string,
): Promise<boolean> {
  const body = token.slice(PREFIX.length, PREFIX.length + PART);
  const signature = token.slice(PREFIX.length + PART);
  return crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret, ["verify"]),
    bytesOf(signature),
    bytesOf(body),
  );
}

/**
 * The SHA-256 a token's row keeps, lowercase hex: the confirm links' own.
 */
export { confirmTokenHash as apiTokenHash } from "../../../lib/confirm-token";

/**
 * Whether `token` has a token's shape and a signature made with
 * `secret`. Reads no database: a forged token costs one HMAC.
 */
export async function isSignedApiToken(
  token: string,
  secret: string,
): Promise<boolean> {
  return SHAPE.test(token) && hasValidSignature(token, secret);
}

/**
 * The token an `Authorization` header carries, when the header is
 * `Bearer` and a token of its shape, signed with `secret`; nothing
 * otherwise. Reads no database.
 */
export async function signedBearerToken(
  header: string,
  secret: string,
): Promise<string | undefined> {
  const token = BEARER.exec(header)?.[1];
  return token !== undefined && (await hasValidSignature(token, secret))
    ? token
    : undefined;
}
