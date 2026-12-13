/**
 * Product link opens, counted (design 364, #1680): what `/out` adds to,
 * and which requests it leaves out.
 *
 * The count names the runner whose garment it is, the product and the UTC
 * day, and nothing about who opened it (privacy policy, "Your closet").
 */
import { sql } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { productLinkClicks } from "../../../db/schema-core";

/**
 * One open of a garment's link: the runner whose garment it is, its
 * product, and when, in unix seconds.
 */
export type LinkOpen = Readonly<{
  ownerId: string;
  productId: string;
  at: number;
}>;

/**
 * The UTC day a time falls on, as `YYYY-MM-DD`: a count's day is the
 * same for every viewer, wherever they are.
 */
export function openDayOf(at: number): string {
  return new Date(at * 1000).toISOString().slice(0, 10);
}

/**
 * Adds one to the open's count for its runner, product and day, starting
 * it at one. One statement, so two opens at once both count.
 */
export async function countLinkOpen(
  db: Pick<PrimaryCoreDb, "insert">,
  open: LinkOpen,
): Promise<void> {
  await db
    .insert(productLinkClicks)
    .values({
      ownerId: open.ownerId,
      productId: open.productId,
      day: openDayOf(open.at),
      count: 1,
    })
    .onConflictDoUpdate({
      target: [
        productLinkClicks.ownerId,
        productLinkClicks.productId,
        productLinkClicks.day,
      ],
      set: { count: sql`${productLinkClicks.count} + 1` },
    });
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
