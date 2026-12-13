/**
 * `/out/<ref>`: a product link, opened through the app so the open can be
 * counted (design 364, #1680).
 *
 * **No URL is ever taken from the request.** The ref names a garment
 * (`g_<id>`), and what opens is that garment's own stored link, after the
 * same read every surface that prints it asks (`allowedLinksOf`): a link
 * that does not parse, is not https, is the app's own, or is denied as
 * typed or as landed, is not served. So the route redirects only where a
 * page already printed a link to, and its printed domain is where it goes.
 *
 * **Who may open it** is who may see the link on a page: the runner whose
 * garment it is, or a viewer of a kit it is on, by the kit's own
 * visibility rule (signed out, a PUBLIC kit's).
 *
 * **Only from our own pages.** A request another site or a typed address
 * sent (`Sec-Fetch-Site` other than `same-origin`) is refused before
 * anything is read, so a copied `/out` link opens nothing; a browser that
 * sends no fetch metadata is let through, as nothing can be told about
 * it. And the link must be on the domain the page printed (`d`), so
 * `/out` never opens a place its page did not name.
 *
 * **One answer for every refusal.** A request from elsewhere, a ref that
 * is not one, a garment that does not exist, one the viewer may not see,
 * a link not served and a domain not the printed one all answer the same
 * 404, so the route says nothing about which.
 */
import { and, eq, exists, or, sql } from "drizzle-orm";

import { coreDb, env, waitUntil } from "../../../env";
import {
  outfitEntries,
  outfitEntryItems,
  wardrobeItems,
} from "../../../db/schema-core";
import { linkDomainOf } from "../../../lib/domain";
import { isSameOriginRequest } from "../../../lib/fetch-site";
import { ulidSchema } from "../../../lib/ids";
import { captureException, type KeepAlive } from "../../ops/sentry";
import {
  isCountedOpen,
  linkOpenPoint,
  type LinkOpen,
} from "../../products/links";
import { entryVisibleTo, worldVisibleEntry } from "../../safety/rules";
import { allowedLinksOf } from "../garment-link";

/**
 * What the route needs from the platform, handed in so a test can watch
 * the count: the work kept alive past the response, where a failed count
 * is reported, and where an open's point is written.
 */
export interface LinkOutDeps {
  readonly keepAlive: KeepAlive;
  readonly report: (error: unknown, context: Record<string, string>) => void;
  readonly write: (point: AnalyticsEngineDataPoint) => void;
}

/**
 * The Worker's own: `waitUntil`, Sentry, and the link-opens dataset
 * (design 364). Nothing is built when this module loads.
 */
export const workerLinkOut: LinkOutDeps = {
  keepAlive: waitUntil,
  report: captureException,
  write: (point) => {
    env.LINK_OPENS.writeDataPoint(point);
  },
};

const GARMENT_REF = "g_";

/**
 * The garment a ref names, or `undefined` for a ref that is not one. A
 * product's own ref (`p_`) is reserved for a product page, which does not
 * exist yet.
 */
function garmentIdOf(ref: string): string | undefined {
  if (!ref.startsWith(GARMENT_REF)) return undefined;
  const id = ulidSchema.safeParse(ref.slice(GARMENT_REF.length));
  return id.success ? id.data : undefined;
}

/**
 * A kit the viewer may open, by the kit's own rule: signed out, a PUBLIC
 * one; signed in, their own or one shared with them.
 */
function kitOpenTo(viewerId: string | undefined) {
  return viewerId === undefined
    ? worldVisibleEntry()
    : entryVisibleTo(viewerId);
}

/**
 * The condition that the garment being read is on a kit the viewer may
 * open, the kits found by `entry_items_item`.
 */
function onAnOpenKitOf(db: ReturnType<typeof coreDb>, viewerId?: string) {
  const onKit = and(
    eq(outfitEntryItems.itemId, wardrobeItems.id),
    kitOpenTo(viewerId),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(outfitEntryItems)
      .innerJoin(outfitEntries, eq(outfitEntries.id, outfitEntryItems.entryId))
      .where(onKit),
  );
}

/**
 * The garment, when the viewer may see its link on some page: it is
 * theirs, or it is on a kit they may open. One read.
 */
async function garmentFor(garmentId: string, viewerId: string | undefined) {
  const db = coreDb();
  const onAnOpenKit = onAnOpenKitOf(db, viewerId);
  const mayOpen =
    viewerId === undefined
      ? onAnOpenKit
      : or(eq(wardrobeItems.userId, viewerId), onAnOpenKit);
  const [garment] = await db
    .select({
      id: wardrobeItems.id,
      productId: wardrobeItems.productId,
      productUrl: wardrobeItems.productUrl,
    })
    .from(wardrobeItems)
    .where(and(eq(wardrobeItems.id, garmentId), mayOpen))
    .limit(1);
  return garment;
}

/**
 * Writes the open's one point after the response, and reports a failed
 * write rather than letting it reach anyone: the redirect has already
 * gone. The daily rollup counts it (`products/links/opens-rollup.ts`).
 */
async function countLater(open: LinkOpen, deps: LinkOutDeps): Promise<void> {
  // Yield first, so the write runs once the response has been handed back.
  await Promise.resolve();
  try {
    deps.write(linkOpenPoint(open));
  } catch (error: unknown) {
    deps.report(error, { surface: "link-out", productId: open.productId });
  }
}

/**
 * The domain the page printed beside the link, which the link must be on:
 * `d` in the request's query, or `undefined` without one.
 */
function printedDomainOf(request: Request): string | undefined {
  return new URL(request.url).searchParams.get("d") ?? undefined;
}

function notFound(): Response {
  return new Response(undefined, {
    status: 404,
    headers: { "cache-control": "no-store" },
  });
}

/**
 * The answer to `/out/<ref>`: a 302 to the garment's link, or a 404.
 * Never cached and never indexed. A person's open of a garment with a
 * product is counted after the response; a garment with no product
 * redirects uncounted.
 */
export async function linkOutResponse(
  request: Request,
  ref: string,
  viewerId: string | undefined,
  deps: LinkOutDeps,
): Promise<Response> {
  const garmentId = isSameOriginRequest(request.headers)
    ? garmentIdOf(ref)
    : undefined;
  const garment =
    garmentId === undefined ? undefined : await garmentFor(garmentId, viewerId);
  if (garment === undefined) return notFound();
  const allowed = await allowedLinksOf(coreDb(), [garment]);
  const link = allowed.get(garment.id);
  if (link === undefined || linkDomainOf(link) !== printedDomainOf(request)) {
    return notFound();
  }
  if (garment.productId !== null && isCountedOpen(request)) {
    deps.keepAlive(
      countLater({ garmentId: garment.id, productId: garment.productId }, deps),
    );
  }
  return new Response(undefined, {
    status: 302,
    headers: {
      location: new URL(link).href,
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}
