/**
 * Product link opens, counted (design 364, #1680): the point `/out`
 * writes for one, and which requests it leaves out.
 *
 * A point names the garment whose link was opened and its product, and
 * Analytics Engine stamps it with the time. Nothing about who opened it:
 * no viewer, address, browser, referrer or URL (privacy policy, "Your
 * closet"). The daily rollup (`opens-rollup.ts`) turns a day's points
 * into `product_link_clicks`, by the runner whose garment it still is.
 */

/**
 * The dataset's name in `wrangler.jsonc`, which is its table's name in
 * the SQL API. `bindings-conformance` pins the binding to it.
 */
export const LINK_OPENS_DATASET = "dialed_link_opens";

/**
 * One open of a garment's link: the garment, and its product.
 */
export type LinkOpen = Readonly<{
  garmentId: string;
  productId: string;
}>;

/**
 * The point for one open: the garment and the product as blobs, which the
 * rollup reads back as `blob1` and `blob2`, and the product as the index
 * Analytics Engine samples by.
 */
export function linkOpenPoint(open: LinkOpen): AnalyticsEngineDataPoint {
  return {
    indexes: [open.productId],
    blobs: [open.garmentId, open.productId],
  };
}

/**
 * The user agents that open a link to read it, not for a person: search
 * crawlers, and the unfurlers of the apps a link is pasted into (Slack,
 * Discord, iMessage, WhatsApp, Facebook, X, LinkedIn, Telegram).
 * iMessage's unfurler names itself as Facebook's and X's, and most of the
 * rest end in "bot".
 */
const READER_AGENT =
  /bot|crawl|spider|slurp|facebook|slack|discord|whatsapp|telegram|linkedin|twitter|preview/iu;

/**
 * Whether a request to open a link is one a person made, and so counts:
 * not a `HEAD`, not a prefetch, and from a user agent that is present
 * and not on the reader list. It decides the count alone; every request
 * is answered the same.
 */
export function isCountedOpen(request: Request): boolean {
  const { headers } = request;
  const agent = headers.get("user-agent") ?? "";
  const purposes = [headers.get("sec-purpose"), headers.get("purpose")];
  return (
    request.method === "GET" &&
    purposes.every((purpose) => !purpose?.includes("prefetch")) &&
    agent !== "" &&
    !READER_AGENT.test(agent)
  );
}
