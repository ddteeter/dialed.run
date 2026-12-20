import { z } from "zod";

import { PASSWORD_MAX_LENGTH } from "../../lib/contracts";
import { readCappedText } from "../../lib/read-capped";
import { listUpTo, textUpTo } from "../../lib/sized";

/**
 * Breach screening for a new password (owner, PR #104), per NIST SP
 * 800-63B §3.1.1.2: verifiers SHALL compare a new password against a list
 * of values known to be commonly used or compromised — and SHALL NOT
 * impose composition rules, which is why there are none anywhere here.
 *
 * **Why not Better Auth's `haveibeenpwned` plugin:** it sets no timeout
 * on its outbound call (law 4) and turns any failure into a 500 that
 * refuses the sign-up (law 5). This is the same check, written to fail
 * open: a slow or broken screen never costs a runner their account, and
 * the miss is reported for a human to see.
 *
 * **k-anonymity:** only the first five hex characters of the password's
 * SHA-1 leave the Worker; the range API answers with every suffix under
 * that prefix, and the match is made here. `Add-Padding` asks for decoy
 * rows (count 0) so the response size says nothing either — and a padded
 * row is never a match.
 */

const RANGE_API = "https://api.pwnedpasswords.com/range/";
const TIMEOUT_MS = 10_000;

/**
 * What the screen found. `unknown` is a screen that could not answer —
 * a timeout, a refusal, a body we could not read — never a verdict.
 */
export type BreachVerdict = "breached" | "clean" | "unknown";

/**
 * One response row: a 35-character uppercase hex suffix and a count,
 * anchored at both ends — anything else in a row means the body is not
 * the range format, and the screen cannot answer.
 */
const ROW = /^[\dA-F]{35}:\d+$/u;

/**
Where a row's suffix ends: 35 hex characters, then the colon.
*/
const SUFFIX_LENGTH = 35;

/**
 * The most of an answer that is read. A padded range is about a thousand
 * rows of some forty characters; these are several times that, and an
 * answer past any of them is not the range format, so the screen cannot
 * answer. `BODY_MAX` is also the bytes read off the response.
 */
const ROW_MAX = 64;
const ROWS_MAX = 10_000;
const BODY_MAX = 1_000_000;

const rowSchema = textUpTo(ROW_MAX)
  .regex(ROW)
  .transform((row) => ({
    suffix: row.slice(0, SUFFIX_LENGTH),
    count: Number(row.slice(SUFFIX_LENGTH + 1)),
  }));

const rangeSchema = textUpTo(BODY_MAX)
  .transform((body) => body.split(/\r?\n/u).filter((line) => line !== ""))
  .pipe(listUpTo(rowSchema, ROWS_MAX));

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export async function breachVerdict(
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BreachVerdict> {
  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  let body: unknown;
  try {
    const response = await fetchImpl(`${RANGE_API}${prefix}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return "unknown";
    // No more of the body than a range is ever held: the read stops past
    // it, and throws.
    body = await readCappedText(response, BODY_MAX, Error);
  } catch {
    // Timed out, never arrived or too large to be a range: `body` stays
    // unset, and the parse below answers "unknown" for it.
  }

  const rows = rangeSchema.safeParse(body);
  if (!rows.success) return "unknown";
  return rows.data.some((row) => row.suffix === suffix && row.count > 0)
    ? "breached"
    : "clean";
}

/**
 * Better Auth's change-password endpoint, as its router and its hooks name
 * it. The breach screen reads its body. `createAuth` closes the path to
 * HTTP, because Change password is the server's (R-124).
 */
export const CHANGE_PASSWORD_PATH = "/change-password";

/**
 * The body a path that sets a password carries, parsed: sign-up's field
 * is `password`; a change's and a reset's is `newPassword` (a reset's
 * token may ride beside it, or in the query). Any other path is not
 * screened, and neither is a password longer than `PASSWORD_MAX_LENGTH`:
 * Better Auth sets none that long.
 */
const NEW_PASSWORD_BODY = z
  .object({ newPassword: textUpTo(PASSWORD_MAX_LENGTH) })
  .transform((body) => ({ secret: body.newPassword }));

const BODY_ON_PATH: ReadonlyMap<
  string | undefined,
  z.ZodType<{ secret: string }>
> = new Map<string | undefined, z.ZodType<{ secret: string }>>([
  [
    "/sign-up/email",
    z.object({ password: textUpTo(PASSWORD_MAX_LENGTH) }).transform((body) => ({
      secret: body.password,
    })),
  ],
  [CHANGE_PASSWORD_PATH, NEW_PASSWORD_BODY],
  ["/reset-password", NEW_PASSWORD_BODY],
]);

export function newPasswordIn(
  path: string | undefined,
  body: unknown,
): string | undefined {
  const parsed = BODY_ON_PATH.get(path)?.safeParse(body);
  return parsed?.success ? parsed.data.secret : undefined;
}

/**
 * The code Better Auth's error carries to the client, where
 * `credentials.ts` lands it on the Password field.
 */
export const BREACHED_CODE = ["PASSWORD", "BREACHED"].join("_");
