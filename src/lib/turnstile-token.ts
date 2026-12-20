/**
 * Cloudflare's documented cap on a Turnstile token's length. Anything
 * longer is not a token, and is refused without spending a call on it.
 */
const MAX_TOKEN_LENGTH = 2048;

/**
 * Whether an attempt's token is one Cloudflare could accept. One without
 * is refused where it arrives, before anything is counted or sent: a
 * local check, with no call out. Isomorphic, so a form's flow in any
 * module can ask it.
 */
export function isCheckableToken(token: string | undefined): token is string {
  return (
    token !== undefined && token !== "" && token.length <= MAX_TOKEN_LENGTH
  );
}
