import ipaddr from "ipaddr.js";

import { MAX_PRODUCT_LINK_LENGTH } from "../../lib/contracts";
import { withoutRootDot } from "../../lib/domain";
import { PageFetchError, readCapped } from "./bounds";
import { spendReceipt, type ReceiptFor } from "../ops/limits";
import { scrapeThroughProxy, type ProxyReceipt } from "./firecrawl";
import { isHoldingPage } from "./holding-page";
import { refreshTarget } from "./meta-refresh";

/**
 * The one outbound fetch enrichment makes, and the only place a product URL
 * reaches the network.
 *
 * Everything here is a bound: https only, no private address space, ten
 * seconds, six megabytes, five redirects.
 *
 * **The SSRF guard is hygiene, not the real risk, and overselling it would be
 * the mistake.** There is no VPC, no origin server, and no instance metadata
 * service on Workers; D1, R2 and Queues are reached through bindings rather
 * than the network. A hostile URL has very little to reach. The guard stays
 * because "we fetch arbitrary user URLs and never checked" is a bad sentence
 * to write later, and because it is nearly free.
 *
 * **The real risk is that the fetch simply fails, and that is permanent.**
 * Extraction improves retroactively — `reextract` re-runs the ladder over a
 * stored snapshot — but a page never retrieved has no snapshot, so nothing
 * later can heal it. Fetch reliability is therefore worth more care than
 * extraction accuracy.
 *
 * **When this starts failing, diagnose before buying anything.** The two
 * failure modes look similar and want opposite tools:
 *
 * - **403 or a challenge page** — bot blocked. The answer is residential or
 *   mobile proxy egress, and it is measured: all eight blocked pages came
 *   back 200 through Firecrawl's `/v2/scrape` with `proxy: "auto"`, on the
 *   **basic** proxy, at **1 credit each** — `auto` never escalated. The
 *   enhanced tier is not plan-gated either; an explicit `proxy: "stealth"`
 *   on a free key also returned 200 and also billed 1. So the cheapest paid
 *   plan's 5,000 credits is ~5,000 pages, not the ~1,000 an earlier estimate
 *   assumed at 5 credits each. It is **not** Cloudflare Browser Rendering: that is *headless*
 *   Chromium leaving from Cloudflare datacenter ranges, and a large share of
 *   retailers sit behind Cloudflare, which identifies its own infrastructure
 *   better than it identifies a random home connection. Same network is their
 *   detection advantage, not our trust — a Worker subrequest gets scored as a
 *   bot like anything else, and every documented remedy (IP allowlist, WAF
 *   rule) requires control of the site being fetched, which we do not have.
 * - **200 with the content missing** — client-rendered. *Now* Browser
 *   Rendering is right, and it is on-platform and effectively free at our
 *   volume: 10 browser hours/month included, which is thousands of pages.
 *
 * The first is wired, in `firecrawl.ts`: a direct fetch first, because it
 * is free and three of fourteen shops allow it, and on a refusal the same URL
 * through the proxy. The second is not — it has exactly one measured
 * instance (the SOAR shorts page), which is enough to know the shape and not
 * enough to buy for.
 */

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

/**
 * The statuses a proxy can do something about: the page exists and the
 * server chose not to serve *us*. 403 is the measured one — every blocked
 * shop in the sample answered with it — and the other three are the
 * shapes a bot wall takes elsewhere: a challenge dressed as auth, a rate
 * limit, a "temporarily unavailable" that is available to a browser. A 404
 * is not here on purpose: a page that does not exist does not exist from a
 * residential address either, and paying a credit to learn that twice is
 * the wrong kind of thorough.
 *
 * 520 is the one Cloudflare code here (#1263, design 297; seen in
 * production). It is a shop's origin answering our request with
 * something empty or unexpected, which is what a filter that drops a
 * Worker's request looks like from our side. The rest of the 52x family
 * would fail the proxy too, on the same path from the shop's edge to its
 * origin. A refused or unanswered connection (521, 522) comes before any
 * request is seen. Routing and TLS (523, 525, 526) fail for every
 * visitor. A slow origin (524) is past our timeout. 530 is about the
 * hostname.
 */
const REFUSALS = new Set([401, 403, 429, 503, 520]);

/**
 * A literal address in a range that must never be reachable from a fetch.
 *
 * **ipaddr.js, not arithmetic** (PR #72 review). The hand-rolled version
 * knew seven IPv4 ranges and three IPv6 prefixes, and the review asked
 * whether a library should own this. It should: the library parses every
 * form an address takes — `::ffff:7f00:1` is loopback written in hex, and
 * `2130706433` is loopback written as one number — and classifies every
 * range IANA reserves, where the hand-rolled list stopped at the ones its
 * author remembered. Multicast, broadcast and the 240/4 reserved block were
 * all reachable before, and each is now refused.
 *
 * `process` unwraps a v4-mapped v6 address to the v4 it carries, so one
 * range check covers both. The rule is an allow-list: `unicast` is the only
 * range a public shop can live in, and everything else — including ranges
 * that embed a v4 address, like 6to4 — is refused without needing to be
 * named. Refusing what it cannot classify is what makes a guard a guard.
 */
function isPrivateAddress(host: string): boolean {
  // A hostname, not an address. Every literal form is valid here, and a
  // name with dots in it is not; the parser is the authority on which is
  // which.
  return ipaddr.isValid(host) && ipaddr.process(host).range() !== "unicast";
}

/**
 * Hostnames we refuse before asking the network anything.
 *
 * **This cannot be complete, and pretending otherwise would be the bug.** A
 * public name that resolves to 127.0.0.1 (DNS rebinding) is invisible here —
 * Workers cannot resolve a name before fetching it, so there is no address to
 * check, and no library changes that: every SSRF filter on npm hooks Node's
 * socket layer, which a Worker does not have. What this stops is the whole
 * literal-address class and the obvious names; the platform's own refusal to
 * route to internal space is the second layer, and the 10s/6MB bounds are
 * the third.
 */
export function isBlockedHost(hostname: string): boolean {
  // Without the DNS root's dot (SA-L04): `localhost.` is `localhost`, and
  // `shop.local.` is `shop.local`, to everything that resolves them.
  const host = withoutRootDot(hostname.toLowerCase());
  // Bracketed IPv6 first, and this is not a tidy-up: a v6 address contains
  // no dot, so the bare-name rule below would have called every public one
  // private and refused it. Found by asserting a public address is allowed.
  return host.startsWith("[")
    ? isBlockedBracketedHost(host)
    : isBlockedNamedHost(host);
}

/**
 * A bracketed IPv6 host. **Fails closed.** An unbalanced bracket is a host
 * we cannot parse, and a guard that shrugs at input it cannot parse is a
 * guard you feed unparseable input. Refusing it costs nothing —
 * `URL.hostname` never produces one.
 */
function isBlockedBracketedHost(host: string): boolean {
  return !host.endsWith("]") || isPrivateAddress(host.slice(1, -1));
}

/**
 * Any other host. An empty host has no dot either, so it needs no clause of
 * its own — and `metadata.google.internal` is caught by `.internal` below,
 * which is why neither is written out. Both were, and both were
 * unreachable.
 */
function isBlockedNamedHost(host: string): boolean {
  return (
    !host.includes(".") || // "localhost", bare names
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isPrivateAddress(host)
  );
}

/**
 * No longer than a link a runner may paste, wherever the address came
 * from: the paste, a redirect, a refresh, or the proxy's report of where
 * it landed. Checked before anything else reads the address, so what a
 * refusal names, what a snapshot records and what the model is shown are
 * all held to it.
 */
function assertShortEnough(href: string): void {
  if (href.length > MAX_PRODUCT_LINK_LENGTH) {
    throw new PageFetchError(
      `Refusing a URL longer than ${String(MAX_PRODUCT_LINK_LENGTH)} characters`,
    );
  }
}

/**
A short enough address, on https, at a host we are willing to ask for.
*/
function assertFetchable(url: URL): void {
  assertShortEnough(url.href);
  if (url.protocol !== "https:") {
    throw new PageFetchError(`Refusing a non-https URL: ${url.protocol}`);
  }
  if (isBlockedHost(url.hostname)) {
    throw new PageFetchError(
      `Refusing a private or local host: ${url.hostname}`,
    );
  }
}

export interface FetchedPage {
  /**
  Where the bytes actually came from, after redirects.
  */
  finalUrl: string;
  html: string;
  /**
   * Which door the page came through. Recorded so the share of pastes that
   * needed the proxy is a number, and a bill that grows has a cause.
   */
  via: "direct" | "proxy";
}

/**
 * What one page is paid with: one of the hour's page fetches, or the
 * owner's eval on their own machine (`eval/`).
 */
export type PageFetchReceipt = ReceiptFor<"page-fetch" | "owner only">;

export interface FetchOptions {
  /**
   * The Firecrawl key, read from `env` by the consumer and passed in so this
   * module stays importable without bindings. Absent or empty means no
   * proxy: a refusal is recorded as a failed fetch, exactly as before there
   * was one.
   */
  proxyApiKey?: string | undefined;
  /**
   * Counts one of the day's proxy calls, answering with the receipt the
   * proxy spends when one was left (`spend-limit.ts`). Over it, a refusal
   * is a failed fetch, exactly as with no key.
   */
  claimProxy: () => Promise<ProxyReceipt | undefined>;
  /**
   * The fetch to use. Absent means the platform's.
   */
  fetchImpl?: typeof fetch | undefined;
}

/**
The next hop of a redirect, resolved against the one that sent us there.
*/
function redirectTarget(response: Response, from: URL): URL {
  const location = response.headers.get("location");
  if (location === null) throw new PageFetchError("Redirect with no target");
  const next = URL.parse(location, from.href);
  if (next === null) throw new PageFetchError("Redirect to an unparseable URL");
  return next;
}

/**
 * A page the shop would not give us, `reason` saying how: a status that is
 * neither a redirect nor ok, or a holding page served with a 200
 * (`isHoldingPage`). Through the proxy when a proxy `canHelp` and there is
 * a key, a failure otherwise.
 *
 * The proxy's own answer can be a holding page too. That is a failed
 * fetch, as a refusal through the proxy is, and never a second call.
 *
 * Proxied from the hop that was refused: every hop before it passed
 * `assertFetchable`, and the proxy follows any further redirects on its own
 * network, where a hop into private space reaches nothing of ours.
 */
async function refused(
  { reason, canHelp }: Refusal,
  at: URL,
  fetchImpl: typeof fetch,
  options: FetchOptions,
): Promise<FetchedPage> {
  const proxy = canHelp ? await proxyFor(options) : undefined;
  if (proxy === undefined) throw new PageFetchError(`Page ${reason}`);
  const proxied = await scrapeThroughProxy(
    at.href,
    proxy.key,
    proxy.receipt,
    fetchImpl,
  );
  assertShortEnough(proxied.finalUrl);
  if (isHeldBack(new URL(proxied.finalUrl), proxied.html)) {
    throw new PageFetchError(`Page ${HOLDING_PAGE} through the proxy`);
  }
  return { ...proxied, via: "proxy" };
}

interface Refusal {
  /**
  What the page did, as the failure's message says it after "Page".
  */
  readonly reason: string;
  /**
  Whether a proxy might be given the page.
  */
  readonly canHelp: boolean;
}

const HOLDING_PAGE = "was a holding page";

/**
 * Whether a page is a holding page that sends a browser nowhere else. One
 * that refreshes to another page is a hop to follow, not an answer.
 */
function isHeldBack(url: URL, html: string): boolean {
  return refreshTarget(html, url) === undefined && isHoldingPage(url, html);
}

/**
 * The proxy's key and a paid call, when there is a key and one of the
 * day's calls is left.
 */
async function proxyFor(
  options: FetchOptions,
): Promise<{ key: string; receipt: ProxyReceipt } | undefined> {
  const { proxyApiKey } = options;
  if (
    // An unset secret arrives as an empty string as often as undefined
    // (#1212), as `model/from-env.ts` says of the model's key.
    proxyApiKey === undefined ||
    proxyApiKey === ""
  ) {
    return undefined;
  }
  const receipt = await options.claimProxy();
  return receipt === undefined ? undefined : { key: proxyApiKey, receipt };
}

/**
 * One hop: the next URL when the server redirects, or the page.
 */
async function fetchHop(
  current: URL,
  fetchImpl: typeof fetch,
  options: FetchOptions,
): Promise<URL | FetchedPage> {
  assertFetchable(current);

  const response = await fetchImpl(current.href, {
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "text/html,application/xhtml+xml" },
  });

  if (response.status >= 300 && response.status < 400) {
    return redirectTarget(response, current);
  }
  // `await`, not a bare `return` of the promise: under workerd the inner
  // rejection is reported as unhandled before the outer promise adopts
  // it — twelve of them across the suite, from tests that passed — and
  // the mutation runner cannot stringify an error that crossed the
  // isolate boundary, so it crashed the dry run instead of reporting it.
  if (!response.ok) {
    const refusal = {
      reason: `returned ${String(response.status)}`,
      canHelp: REFUSALS.has(response.status),
    };
    return await refused(refusal, current, fetchImpl, options);
  }
  const html = await readCapped(response);
  if (isHeldBack(current, html)) {
    const refusal = { reason: HOLDING_PAGE, canHelp: true };
    return await refused(refusal, current, fetchImpl, options);
  }
  return { finalUrl: current.href, html, via: "direct" };
}

/**
 * Fetch a product page under every bound above.
 *
 * **Redirects are followed by hand**, because `redirect: "follow"` would let
 * hop two land somewhere hop one was checked to prevent — a public URL that
 * 302s to `http://169.254.169.254/` is the whole attack, and the platform
 * hands back only the final response. Each hop is re-validated.
 *
 * **A meta refresh is a hop too** (R-176, design 171): a page that sends a
 * browser on is a redirect whatever status it came with, so it counts
 * against the same limit and its target passes the same checks — the
 * proxied page's included, whose next hop is ours to make.
 *
 * **One page is one of the hour's page fetches**, whatever its hops: the
 * receipt is spent first, before any hop is checked or asked, and every
 * hop, redirect or refresh, is one turn of the one loop below, so
 * `MAX_REDIRECTS` bounds what one receipt reaches.
 */
export async function fetchProductPage(
  rawUrl: string,
  receipt: PageFetchReceipt,
  options: FetchOptions,
): Promise<FetchedPage> {
  spendReceipt(receipt, "page-fetch");
  const { fetchImpl = fetch } = options;
  const parsed = URL.parse(rawUrl);
  if (parsed === null) throw new PageFetchError("Unparseable URL");

  let current = parsed;
  let { proxyApiKey } = options;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const answer = await fetchHop(current, fetchImpl, {
      ...options,
      proxyApiKey,
    });
    if (answer instanceof URL) {
      current = answer;
      continue;
    }
    const refresh = refreshTarget(answer.html, new URL(answer.finalUrl));
    if (refresh === undefined) return answer;
    current = refresh;
    // The proxy once per page: a proxied page that sends us on to another
    // refusal is a failed fetch, not a second credit.
    if (answer.via === "proxy") proxyApiKey = undefined;
  }
  throw new PageFetchError(`More than ${String(MAX_REDIRECTS)} redirects`);
}
