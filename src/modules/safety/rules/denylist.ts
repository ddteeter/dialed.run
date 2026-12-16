/**
 * Link hygiene for product URLs (packet §3).
 *
 * https-only is already enforced in 101, so this file owns the half that
 * was not: the denylist check, and the bare domain the UI renders next to
 * the link text so a runner can see where a link goes before following it.
 *
 * `rel="ugc nofollow"` belongs to whichever component renders the
 * anchor, not here — a function that returns a domain has no business
 * knowing about HTML attributes.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import {
  domainDenylist,
  linkLandings,
  userProfiles,
} from "../../../db/schema-core";
import { primaryCoreDb } from "../../../env";
import { domainOf, typedSite } from "../../../lib/domain";
import { inJsonList } from "../../../lib/sql/json-list";
import { columnWhere } from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";

import { keyRow } from "../../ops/create-keys";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { didTakeAsShown, heldDelete } from "../../../lib/sql/held-delete";
import { isPublicSuffix, PublicSuffixError } from "./public-suffix";

type Db = ReturnType<typeof drizzle>;

// Primary: the denylist is read to refuse a save, and an operator's new
// entry must hold at once (D-123, design 143).
function db() {
  return primaryCoreDb();
}

/**
 * A host and every parent domain above it: `shop.spam.example` is
 * `shop.spam.example` and `spam.example`. A denied row is a registrable
 * host (contracts), so denying it denies everything under it (design 163,
 * owner Q2). The last label alone is never one: it is a TLD, and no
 * reviewer means "every .com".
 */
function suffixesOf(domain: string): string[] {
  const labels = domain.split(".");
  return labels.slice(0, -1).map((_, index) => labels.slice(index).join("."));
}

/**
 * Which of these domains are denied, by their own row or a parent's, in
 * one read of the denylist by its key, whatever the batch size: the
 * candidates are bound as one JSON list, each once, so a host of any
 * number of labels is one parameter.
 */
async function deniedAmong(
  database: Db,
  domains: ReadonlySet<string>,
): Promise<Set<string>> {
  const candidates = new Set(
    [...domains].flatMap((domain) => suffixesOf(domain)),
  );
  const listed = new Set(
    await columnWhere(
      database,
      domainDenylist,
      domainDenylist.domain,
      inJsonList(domainDenylist.domain, [...candidates]),
    ),
  );
  return new Set(
    [...domains].filter((domain) =>
      suffixesOf(domain).some((suffix) => listed.has(suffix)),
    ),
  );
}

/**
 * Which of these links are denied: by their own domain, or by the domain
 * enrichment found they land on (R-176, design 171). The answer holds the
 * links exactly as given, so a caller asks `denied.has(url)`.
 *
 * **The one rule** (design 163). The save's refusal and every surface that
 * shows a link ask this, so a link cannot be refused at save and shown
 * somewhere else, or the reverse — and a link that redirects somewhere
 * denied is refused and hidden exactly like one typed there.
 *
 * The handle is the caller's: a save's refusal reads the primary, and a
 * page reads its replica (owner Q4), where a new denial lands within the
 * same minute its cache already accepts.
 *
 * A link we cannot parse, or that is not https, is never in the answer —
 * it is invalid, which is a different answer with a different message,
 * and conflating them would tell a runner their perfectly good link was
 * blocked. A batch with no valid link makes no read.
 */
export async function deniedLinksOf(
  database: Db,
  urls: readonly (string | undefined)[],
): Promise<Set<string>> {
  const links = new Map<string, string>();
  const valid: string[] = [];
  for (const url of urls) {
    const domain = domainOf(url);
    if (domain === undefined) continue;
    links.set(String(url), domain);
    valid.push(String(url));
  }
  if (valid.length === 0) return new Set();
  const rows = await database
    .select({ url: linkLandings.url, domain: linkLandings.landedDomain })
    .from(linkLandings)
    .where(inJsonList(linkLandings.url, valid));
  const landings = new Map(rows.map(({ url, domain }) => [url, domain]));
  const denied = await deniedAmong(
    database,
    new Set([...links.values(), ...landings.values()]),
  );
  return new Set(
    [...links]
      .filter(
        ([url, domain]) =>
          denied.has(domain) || denied.has(String(landings.get(url))),
      )
      .map(([url]) => url),
  );
}

/**
 * Whether this link is denied: `deniedLinksOf` for one link, on the
 * primary, for a save's refusal.
 */
export async function isDeniedLink(url: string | undefined): Promise<boolean> {
  const denied = await deniedLinksOf(db(), [url]);
  return denied.size > 0;
}

/**
 * Whether this link is denied now, by its own domain or the domain
 * enrichment's read of it landed on — and the landing is recorded first,
 * so every later read of the link answers the same way (R-176, design
 * 171). Enrichment asks before it stores anything, and throws the read
 * away on `true`.
 *
 * Only a landing on another domain is a row: a link that lands at home
 * is answered by its own domain, now and at every later read. A landing
 * with no https domain has nothing to hold against the denylist, so its
 * read is refused rather than let past the rule; it leaves no row, so the
 * link itself is not hidden. Only the proxy, following redirects on its
 * own network, can arrive at one.
 *
 * Primary, like the save's refusal: an operator's new denial holds at
 * once, and the landing is a write.
 */
export async function isDeniedOnLanding(
  link: string,
  landedUrl: string,
): Promise<boolean> {
  const landed = domainOf(landedUrl);
  if (landed === undefined) return true;
  if (landed !== domainOf(link)) {
    const checkedAt = nowSeconds();
    await db()
      .insert(linkLandings)
      .values({ url: link, landedDomain: landed, checkedAt })
      .onConflictDoUpdate({
        target: linkLandings.url,
        set: { landedDomain: landed, checkedAt },
      });
  }
  return isDeniedLink(link);
}

/**
 * Adds a domain to the denylist. Seeded with link shorteners and
 * redirectors (R-176, core's seed migration); the Desk adds the rest
 * (#1166).
 *
 * The stored form is `typedSite`'s, the one the Desk's confirm shows, so
 * a reviewer pasting a full URL and a reviewer typing a bare host both
 * land on the same row. The reason is required (owner, 2026-11-29): the
 * row is the only record of why, and an undeny reads it first. A site
 * that is itself a public suffix is refused on the Domain field (#1312).
 */
export async function denyDomain(
  domainOrUrl: string,
  addedBy: string,
  reason: string,
  key?: string,
): Promise<void> {
  const domain = typedSite(domainOrUrl);
  if (isPublicSuffix(domain)) throw new PublicSuffixError(domain);
  const database = primaryCoreDb();
  // batch-unguarded -- a domain denied already stays denied, and a press's
  // key is kept beside it all the same
  const denial = database
    .insert(domainDenylist)
    .values({ domain, addedBy, reason, createdAt: nowSeconds() })
    .onConflictDoNothing();
  if (key === undefined) {
    await denial;
    return;
  }
  // The press's key first, and guarded (design 324, #1405): a press
  // already answered, even by a twin that ran alongside this one, denies
  // nothing again, so its late duplicate after another operator's Undeny
  // leaves the domain allowed.
  await runGuarded(database, [
    ...guarded(
      database,
      keyRow(database, {
        userId: addedBy,
        kind: "domain_deny",
        key,
        targetId: domain,
        while: sql`1`,
      }),
      "domain-deny-press",
    ),
    denial,
  ]);
}

/**
 * Takes a domain off the denylist (#1166; owner, 2026-11-29): the row the
 * Desk showed, by its domain and when it was added, so a retried Undeny
 * cannot delete a newer denial of the same domain. Nothing references
 * the row, and every surface asks `deniedLinksOf` at each read, so a link
 * the denial hid shows again at its next read.
 *
 * Held to the row as shown (`heldDelete`): a denial already gone is done,
 * and a newer denial of the domain standing where the press looked is
 * refused, so the page reads it again.
 */
export async function undenyDomain(
  domain: string,
  createdAt: number,
): Promise<void> {
  didTakeAsShown(
    await heldDelete(db(), domainDenylist, {
      asShown: denialAt(domain, createdAt),
      stands: eq(domainDenylist.domain, domain),
    }),
  );
}

// The row a denial is: its domain, and when it was added.
function denialAt(domain: string, createdAt: number) {
  return and(
    eq(domainDenylist.domain, domain),
    eq(domainDenylist.createdAt, createdAt),
  );
}

/**
 * One row of the Desk's list: who added it is their handle, "seed" for
 * the seed migration's rows, or nobody when the adder has no handle.
 */
export interface DeniedDomain {
  domain: string;
  reason: string | undefined;
  who: string | undefined;
  createdAt: number;
}

/**
 * The adder the seed migration names (core's `0001_seed.sql`).
 */
const SEED_ADDER = "seed";

/**
 * Every denied domain, newest first, for the Desk. The whole table: it is
 * an operator's list, a few dozen rows. Read from the primary, like the
 * rest of this file, so the list the Desk re-reads straight after a Deny
 * or an Undeny already shows it.
 */
export async function deniedDomains(): Promise<DeniedDomain[]> {
  const rows = await db()
    .select({
      domain: domainDenylist.domain,
      reason: domainDenylist.reason,
      addedBy: domainDenylist.addedBy,
      handle: userProfiles.username,
      createdAt: domainDenylist.createdAt,
    })
    .from(domainDenylist)
    .leftJoin(userProfiles, eq(userProfiles.userId, domainDenylist.addedBy))
    .orderBy(desc(domainDenylist.createdAt), asc(domainDenylist.domain));
  return rows.map(({ domain, reason, addedBy, handle, createdAt }) => ({
    domain,
    reason: reason ?? undefined,
    who: whoAdded(addedBy, handle),
    createdAt,
  }));
}

function whoAdded(addedBy: string, handle: string | null): string | undefined {
  if (addedBy === SEED_ADDER) return SEED_ADDER;
  return handle === null ? undefined : `@${handle}`;
}
