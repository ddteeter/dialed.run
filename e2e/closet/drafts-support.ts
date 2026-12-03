import { eq, inArray } from "drizzle-orm";

import {
  closetDrafts,
  linkReads,
  wardrobeItems,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { closetUserId } from "../conformance/closet-seed";
import { withLocalDb } from "../support/local-db";

/**
 * Two shop pages the catalogue has already read, so a paste of either is
 * FILLED at once, with no fetch: what a link read leaves behind once it is
 * done (design 318). Unique to the run, so no other run's rows match.
 */
export interface ReadLinks {
  readonly halfZip: string;
  readonly shorts: string;
  readonly unread: string;
}

export async function seedReadLinks(): Promise<ReadLinks> {
  const run = newUlid().toLowerCase();
  const links = {
    halfZip: `https://harrier.example/${run}/merino-half-zip`,
    shorts: `https://bandit.example/${run}/5in-split`,
    // No read, and a host that never answers: it stays READING until its
    // read fails or its deadline passes, and then NEEDS YOU.
    unread: `https://mystery.invalid/${run}/p/8841`,
  };
  const now = nowSeconds();
  const read = (url: string, extracted: Record<string, string>) => ({
    id: newUlid(),
    url,
    status: "done" as const,
    extracted: JSON.stringify(extracted),
    rung: "jsonld" as const,
    createdAt: now,
  });
  await withLocalDb(({ core }) =>
    core.insert(linkReads).values([
      read(links.halfZip, {
        name: "Merino half-zip",
        brand: "Harrier",
        categoryHint: "top",
        type: "halfZip",
      }),
      read(links.shorts, {
        name: '5" split short',
        brand: "Bandit",
        categoryHint: "bottom",
        type: "shorts",
      }),
    ]),
  );
  return links;
}

/**
 * The closet account's drafts and the pieces a run added, and the reads
 * it seeded or made, gone: the journey leaves the account as it found it.
 */
export async function clearDrafted(links: ReadLinks): Promise<void> {
  const userId = await closetUserId();
  const urls = Object.values(links);
  await withLocalDb(async ({ core }) => {
    await core.delete(closetDrafts).where(eq(closetDrafts.userId, userId));
    await core
      .delete(wardrobeItems)
      .where(inArray(wardrobeItems.productUrl, urls));
    await core.delete(linkReads).where(inArray(linkReads.url, urls));
  });
}
