/**
 * Purging the open web's pages from the edge by tag (design 163, D-154):
 * what a write that takes a page back calls, so the page goes within the
 * purge rather than the TTL.
 *
 * **An accelerator, never the guarantee.** The 60-second TTL
 * (`./public-cache.ts`) bounds how long a retracted page can stay up
 * whatever happens here. Workers Caching rate-limits purges at the Free
 * tier's limits (5 calls a minute, a bucket of 25) whatever the plan, so a
 * burst of retractions can be refused; one call carries all of a
 * retraction's tags, and a ban or a leaving names the runner, not each
 * kit.
 *
 * **Never fails or delays the write** (law 5). The purge runs in
 * `waitUntil`, after the write's own batch, and a refusal or a throw is
 * reported to Sentry (law 7) with the tags it named, as ids: a handle's
 * tag goes as its prefix alone, never the handle, and never a body. What
 * the edge said goes as a refusal's codes and their count, or the name of
 * what was thrown, never its words. Then nothing else happens.
 *
 * **Degrades where there is no cache.** The runtime exports `cache` with
 * no `purge` when Workers Caching is not on, as under vitest's workerd and
 * `vite dev`; then there is nothing to purge and the call does nothing.
 */
import { cache, coreDb, waitUntil } from "../../../env";
import {
  countWithin,
  spendReceipt,
  Uncounted,
  type ReceiptFor,
} from "../limits";
import {
  handleCacheTag,
  scopeOfTags,
  type PurgeTags,
  type TaggedScope,
} from "../../../lib/cache-tags";

import { syncPublicPhotosLater } from "./public-photos";
import { captureException, type KeepAlive } from "../sentry";

/**
 * The part of the Worker's cache a purge uses. `purge` is optional because
 * the runtime may not have one (above).
 */
export interface EdgeCache {
  readonly purge?: CacheContext["purge"];
}

/**
What a purge needs from the platform, handed in so a test can watch it.
*/
export interface PurgeDeps {
  readonly edge: EdgeCache;
  readonly keepAlive: KeepAlive;
  readonly report: (error: unknown, context: Record<string, string>) => void;
}

/**
 * What a purge takes: the runner's own count, or why it needs none. A
 * cron's purge and an operator's are bounded by who can start them; a
 * runner's purge whose count failed to answer goes uncounted (fail open),
 * reported where the count failed.
 */
export type PurgeReceipt = ReceiptFor<
  "purge-runner" | "cron" | "operator" | "count unavailable"
>;

/**
 * Purges `tags` from `deps.edge` in the background, once each, spending
 * `receipt` first, so one count purges once. Nothing to name, or no cache
 * to purge, does nothing.
 */
export function purgeTags(
  receipt: PurgeReceipt,
  deps: PurgeDeps,
  tags: readonly string[],
): void {
  spendReceipt(receipt, "purge-runner");
  const { edge } = deps;
  const unique = [...new Set(tags)];
  if (unique.length === 0 || typeof edge.purge !== "function") return;
  const purge = edge.purge.bind(edge);
  deps.keepAlive(settle(() => purge({ tags: unique }), unique, deps.report));
}

/**
 * The purge, settled: a refusal (a rate limit, say) or a throw is
 * reported, and the promise always resolves. `run` is called inside the
 * `try`, so a purge that throws before it returns a promise is caught too.
 *
 * The report is built here, from the tags and what `thrownName` and the
 * codes say: the edge's own message, and the error it threw, are text
 * this module did not write, and neither is handed on.
 */
async function settle(
  run: () => Promise<CachePurgeResult>,
  tags: readonly string[],
  report: PurgeDeps["report"],
): Promise<void> {
  const context = { tags: tags.map((tag) => reportedTag(tag)).join(",") };
  try {
    const result = await run();
    if (result.success) return;
    report(new Error("edge purge refused"), {
      ...context,
      codes: result.errors.map((error) => String(error.code)).join(","),
      count: String(result.errors.length),
    });
  } catch (error: unknown) {
    report(new Error("edge purge failed"), {
      ...context,
      thrown: thrownName(error),
    });
  }
}

/**
 * What a report says was thrown: the error's name when it is one of the
 * few a fetch or the runtime raises, and "other" for every other name
 * and for anything that is not an error. A closed list, since an error
 * may name itself anything.
 */
function thrownName(error: unknown): string {
  if (!(error instanceof Error)) return "other";
  return ["AbortError", "TimeoutError", "TypeError", "Error"].includes(
    error.name,
  )
    ? error.name
    : "other";
}

/**
 * A tag as a report names it: a handle's tag as its prefix alone, since
 * the runner's tag in the same purge says whose page it was. Every other
 * tag is an id and goes as built.
 */
function reportedTag(tag: string): string {
  return tag.startsWith(HANDLE_TAG) ? HANDLE_TAG : tag;
}

const HANDLE_TAG = handleCacheTag("");

/**
 * What the Worker's purges run on: its own cache, kept alive past the
 * response, refusals to Sentry. References only, so nothing is built when
 * this module loads.
 */
const workerPurge: PurgeDeps = {
  edge: cache,
  keepAlive: waitUntil,
  report: captureException,
};

/**
 * The purge every writer uses: `purgeTags` on the Worker's own cache, and
 * the public photo reconcile for the kits and runners the tags name
 * (design 163 step 8), so whatever takes a page back takes its photos'
 * copies back too — and a kit made PUBLIC gets its copies. Both in the
 * background; neither can fail the write.
 */
export function purgeAndSync(
  deps: PurgeDeps,
  sync: (scope: TaggedScope) => void,
  receipt: Uncounted<"cron" | "operator">,
  tags: readonly string[],
): void {
  purgeTags(receipt, deps, tags);
  sync(scopeOfTags(tags));
}

/**
 * An uncounted purge, holding the receipt it purges on, so a test of a
 * caller's wiring can read which reason the caller named.
 */
export type UncountedPurge = PurgeTags & {
  readonly receipt: Uncounted<"cron" | "operator">;
};

/**
 * `purgeAndSync` on the Worker's own cache and buckets, uncounted: for a
 * cron or an operator, which names itself as the reason. A runner's own
 * write purges through `purgePublicPagesFor`.
 */
export function purgePublicPages(
  receipt: Uncounted<"cron" | "operator">,
): UncountedPurge {
  const purge = (tags: readonly string[]): void => {
    purgeAndSync(workerPurge, syncPublicPhotosLater, receipt, tags);
  };
  return Object.assign(purge, { receipt });
}

/**
 * How many edge purges one runner's own writes may make in a minute
 * (SA-L15; owner, 2026-11-16).
 */
export const PURGES_PER_RUNNER_PER_MINUTE = 2;

const MINUTE_S = 60;

/**
 * `purgeAndSync`, with the edge purge held to `count` (SA-L15): the
 * platform's purge allowance is one bucket for the whole account, so one
 * runner's writes may spend only their own share of it. `count` hands
 * back the purge's receipt while the share allows, and nothing past it;
 * then the page waits out its 60-second lifetime, which is the guarantee.
 * The public photo reconcile always runs, since it is what takes a
 * photo's copy back. A count that fails to answer is reported once, under
 * the purge's own kind, and the purge goes uncounted (fail open: the
 * purge is the accelerator).
 */
export function purgeAndSyncWithin(
  deps: PurgeDeps,
  sync: (scope: TaggedScope) => void,
  count: () => Promise<ReceiptFor<"purge-runner"> | undefined>,
  tags: readonly string[],
): void {
  sync(scopeOfTags(tags));
  deps.keepAlive(purgeIfCounted(deps, count, tags));
}

async function purgeIfCounted(
  deps: PurgeDeps,
  count: () => Promise<ReceiptFor<"purge-runner"> | undefined>,
  tags: readonly string[],
): Promise<void> {
  let receipt: PurgeReceipt | undefined;
  try {
    receipt = await count();
  } catch (error: unknown) {
    deps.report(error, { kind: "purge-runner" });
    receipt = new Uncounted("count unavailable");
  }
  if (receipt !== undefined) purgeTags(receipt, deps, tags);
}

/**
The purge a runner's own write makes: `purgePublicPages`, counted per runner.
*/
export function purgePublicPagesFor(userId: string): PurgeTags {
  const count = () =>
    countWithin(
      coreDb(),
      "purge-runner",
      userId,
      PURGES_PER_RUNNER_PER_MINUTE,
      MINUTE_S,
    );
  return (tags) => {
    purgeAndSyncWithin(workerPurge, syncPublicPhotosLater, count, tags);
  };
}
