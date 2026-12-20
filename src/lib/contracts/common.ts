/**
 * Common — one section of the shared contracts, re-exported whole by
 * `../contracts.ts`. Import from there, not from here.
 */
import { isOwnHost } from "../domain";
import { textUpTo } from "../sized";

// ---- Common ---------------------------------------------------------------

/**
 * Characters a short name never needs and a reader never sees: the
 * direction overrides, embeddings and isolates (U+202A–202E,
 * U+2066–2069), the direction marks (U+200E, U+200F, U+061C), and the
 * zero-width space, word joiner and byte-order mark (U+200B, U+2060,
 * U+FEFF). The zero-width joiner and non-joiner stay: Persian, several
 * Indic scripts and emoji sequences are spelt with them.
 */
const HIDDEN_CONTROLS =
  /[\u{202A}-\u{202E}\u{2066}-\u{2069}\u{200E}\u{200F}\u{61C}\u{200B}\u{2060}\u{FEFF}]/gu;

/**
 * A name with its hidden controls taken out, so it reads in the line it
 * is printed in and nothing else of that line moves. Applied before a
 * field's length is checked.
 */
export function withoutHiddenControls(value: string): string {
  return value.replaceAll(HIDDEN_CONTROLS, "");
}

/**
 * A link, checked by parsing rather than by pattern.
 *
 * `URL.parse` returns null instead of throwing, which is why there is no
 * try/catch here any more. The old version wrapped `new URL` and returned
 * false from a `catch` — behaviourally identical, but the catch body was a
 * mutant nothing could kill (an empty catch returns undefined, which zod
 * rejects exactly as false does) and a Stryker directive cannot attach
 * above a `} catch {`. Removing the construct beat exempting it.
 *
 * A scheme allowlist rather than a prefix check because the value reaches
 * an `href`: `javascript:` parses as a URL perfectly well.
 *
 * Round 43 #93's two words: one for what is not a link at all, and one for
 * a link on a scheme not allowed here. A host with no dot is not a shop's
 * page, and `javascript:` has no host, so both read as "not a link". One
 * parse answers both, so the scheme is only asked of a string that read as
 * a URL.
 */
function linkProblem(
  value: string,
  schemes: ReadonlySet<string>,
): string | undefined {
  const url = URL.parse(value);
  if (!url?.hostname.includes(".") || isOutsizedHost(url.hostname)) {
    return "That isn't a link. Paste the address of the shop's page.";
  }
  if (isOwnHost(url.hostname)) {
    return "That's a dialed.run page. Paste the address of the shop's page.";
  }
  return schemes.has(url.protocol) && SCHEME_THEN_SLASHES.test(value)
    ? undefined
    : "Use a link that starts with https://.";
}

/**
 * The longest host a name can be (DNS's own 253), and more labels than any
 * shop's address has: a host past either is not a shop's page, whatever
 * else it parses as (owner, 2026-11-21).
 */
export const MAX_HOST_LENGTH = 253;
export const MAX_HOST_LABELS = 10;

function isOutsizedHost(hostname: string): boolean {
  return (
    hostname.length > MAX_HOST_LENGTH ||
    hostname.split(".").length > MAX_HOST_LABELS
  );
}

/**
 * A web scheme followed by exactly `//`, as typed. A link is read the same
 * way on its own and as an `href` on one of our pages only when both
 * slashes are there, so nothing else is taken.
 */
const SCHEME_THEN_SLASHES = /^https?:\/\/(?!\/)/iu;

const HTTPS_ONLY: ReadonlySet<string> = new Set(["https:"]);
const WEB_SCHEMES: ReadonlySet<string> = new Set(["https:", "http:"]);

/**
 * An https URL and nothing else: what the build reads or fetches itself,
 * such as a product page's image (`extractedProductSchema`). Plain
 * refinement, no transform, because the enrichment model is handed this
 * contract as JSON Schema, and a transform cannot be written there.
 */
export function httpsUrlProblem(value: string): string | undefined {
  return linkProblem(value, HTTPS_ONLY);
}

/**
 * The longest product link kept (SA-M17): longer than any shop's page
 * address, and short enough that a link is never a store of text.
 */
export const MAX_PRODUCT_LINK_LENGTH = 2048;

export const httpsUrlSchema = textUpTo(MAX_PRODUCT_LINK_LENGTH).superRefine(
  (value, context) => {
    const problem = httpsUrlProblem(value);
    if (problem !== undefined) context.addIssue(problem);
  },
);

/**
 * A product link a runner typed (F's link, a product's source page).
 * **An explicit `http://` is accepted and stored as `https://`** (owner,
 * 2026-11-06, D-166; round 43 #93 as round 48 re-read it: "only a non-URL
 * errors"). The parsed value is still https only, so every reader of it —
 * an `href`, the enrichment fetch — sees nothing else. **The known
 * tracking parameters in `TRACKING_PARAMETERS` are removed on save**;
 * the rest of the query stays, including any the table does not name.
 *
 * `productLinkProblem` is the check itself, as the one sentence a runner
 * reads or `undefined` for a good link: F's blur and Edit's opening error
 * ask it directly rather than digging the first issue out of a parse.
 */
export function productLinkProblem(value: string): string | undefined {
  return value.length > MAX_PRODUCT_LINK_LENGTH
    ? PRODUCT_LINK_TOO_LONG
    : linkProblem(value, WEB_SCHEMES);
}

/**
The sentence for a link past it (owner, 2026-11-16).
*/
export const PRODUCT_LINK_TOO_LONG =
  "That link is too long. Paste the shop page's address.";

/**
 * The same link on https. Only the scheme moves: the rest is the runner's
 * own text, so a link that was already https comes back as typed
 * rather than as `URL`'s normalised spelling of it.
 */
function upgraded(value: string): string {
  // Runs only on a value the refinement passed, so its scheme is one of
  // the two, in either case.
  return value.replace(HTTP_SCHEME, "https:");
}

const HTTP_SCHEME = /^http:/iu;

/**
 * The known tracking and identifying parameters removed from a product
 * link on save: a name in `names`, or one starting with `prefix`, in any
 * case. Only these: a parameter the table does not name stays.
 * Every other parameter stays, `ref` and `tag` among them, since a shop
 * may need it to find the page.
 */
export const TRACKING_PARAMETERS = {
  prefix: "utm_",
  names: new Set([
    // Ad and search click ids.
    "gclid",
    "gclsrc",
    "gbraid",
    "wbraid",
    "dclid",
    "gad_source",
    "srsltid",
    "fbclid",
    "msclkid",
    "ttclid",
    "twclid",
    "li_fat_id",
    "yclid",
    "ysclid",
    "igshid",
    "epik",
    "rdt_cid",
    "_gl",
    "_ga",
    // Mail and subscriber ids.
    "mc_cid",
    "mc_eid",
    "_hsenc",
    "_hsmi",
    "mkt_tok",
    "_kx",
    "ck_subscriber_id",
    "ml_subscriber",
    "ml_subscriber_hash",
    "oly_enc_id",
    "oly_anon_id",
    "vero_id",
    "vero_conv",
    "_bta_tid",
    "_bta_c",
    // Affiliate network ids.
    "irclickid",
    "irgwc",
    "cjevent",
    "cjdata",
    "awc",
    "sscid",
    "ranmid",
    "raneaid",
    "ransiteid",
    "ranlinkid",
    "clickref",
  ]),
} as const;

/**
 * The link with the parameters `TRACKING_PARAMETERS` names gone. Each kept piece of the
 * query, and the fragment, stay exactly as typed and in order; a query
 * left with nothing loses its `?`.
 */
function withoutTracking(value: string): string {
  const hash = value.indexOf("#");
  const beforeHash = hash === -1 ? value : value.slice(0, hash);
  const fragment = value.slice(beforeHash.length);
  const question = beforeHash.indexOf("?");
  if (question === -1) return value;
  const kept = beforeHash
    .slice(question + 1)
    .split("&")
    .filter((piece) => !isTrackingParameter(piece));
  const query = kept.length === 0 ? "" : `?${kept.join("&")}`;
  return `${beforeHash.slice(0, question)}${query}${fragment}`;
}

function isTrackingParameter(piece: string): boolean {
  const equals = piece.indexOf("=");
  const name = equals === -1 ? piece : piece.slice(0, equals);
  const lower = name.toLowerCase();
  return (
    TRACKING_PARAMETERS.names.has(lower) ||
    lower.startsWith(TRACKING_PARAMETERS.prefix)
  );
}

export const productLinkSchema = textUpTo(
  MAX_PRODUCT_LINK_LENGTH,
  PRODUCT_LINK_TOO_LONG,
)
  .superRefine((value, context) => {
    const problem = productLinkProblem(value);
    if (problem !== undefined) context.addIssue(problem);
  })
  .transform((value) => upgraded(withoutTracking(value)));
