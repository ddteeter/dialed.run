import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { outfitEntries, wardrobeItems } from "../../src/db/schema-core";
import { env } from "../../src/env";

import {
  attachKit,
  ForbiddenError,
  getEntryDetail,
  submitVerdict,
} from "../../src/modules/feed/entries/entries";
import { followingFeed } from "../../src/modules/feed/following/feed";
import { follow } from "../../src/modules/feed/following/follows";
import { otherProfile } from "../../src/modules/feed/following/profiles";
import { matchTally } from "./synced-consensus";
import { pointConditions } from "./conditions-fixture";
import {
  makeEntry,
  makeItem,
  makeObservation,
  makeRun,
  makeUser,
  makeVerifiedUser,
  NOW,
} from "./helpers";
import { purgePublicPages } from "../../src/modules/ops/public-web";
import { newUlid } from "../../src/lib/ids";
import { revisionOf } from "./helpers";

describe("authorization", () => {
  it("refuses to attach a kit to another user's run", async () => {
    const owner = await makeUser();
    const attacker = await makeUser();
    const runId = await makeRun({ userId: owner });

    await expect(
      attachKit({
        idempotencyKey: newUlid(),
        userId: attacker,
        runId,
        itemIds: [],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("only lets the picker use the user's own items", async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const runId = await makeRun({ userId: owner });
    const strangersItem = await makeItem({ userId: stranger });

    await expect(
      attachKit({
        idempotencyKey: newUlid(),
        userId: owner,
        runId,
        itemIds: [strangersItem],
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses a retired garment on a new kit, and makes no entry", async () => {
    // The picker hides retired pieces; a kit that names one anyway (a
    // stale suggestion, a replayed request) is refused by the server.
    const owner = await makeUser();
    const runId = await makeRun({ userId: owner });
    const current = await makeItem({ userId: owner });
    const retired = await makeItem({ userId: owner });
    await drizzle(env.DIALED_CORE)
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, retired));

    await expect(
      attachKit({
        idempotencyKey: newUlid(),
        userId: owner,
        runId,
        itemIds: [current, retired],
      }),
    ).rejects.toThrow("a retired garment cannot join a new kit");
    const entries = await drizzle(env.DIALED_CORE)
      .select({ id: outfitEntries.id })
      .from(outfitEntries)
      .where(eq(outfitEntries.runId, runId));
    expect(entries).toHaveLength(0);

    // The same kit without it attaches.
    await expect(
      attachKit({
        idempotencyKey: newUlid(),
        userId: owner,
        runId,
        itemIds: [current],
      }),
    ).resolves.toEqual(expect.any(String));
  });

  it("hides a private entry's detail from everyone but its owner", async () => {
    const owner = await makeUser();
    const viewer = await makeUser();
    const runId = await makeRun({ userId: owner });
    const entryId = await makeEntry({
      userId: owner,
      runId,
      audience: "private",
    });

    await expect(getEntryDetail(entryId, viewer)).resolves.toBeUndefined();
    await expect(getEntryDetail(entryId, owner)).resolves.toMatchObject({
      id: entryId,
    });
    await expect(getEntryDetail(entryId, undefined)).resolves.toBeUndefined();
    // The run's own title is its runner's, and is not sent (SA-L15).
    await expect(getEntryDetail(entryId, owner)).resolves.not.toHaveProperty(
      "runTitle",
    );
  });

  it("never shows a private entry in a follower's feed", async () => {
    const author = await makeVerifiedUser();
    const follower = await makeUser();
    await follow(follower, author);

    const publicRun = await makeRun({ userId: author });
    const privateRun = await makeRun({ userId: author });
    const publicEntry = await makeEntry({
      userId: author,
      runId: publicRun,
      audience: "runners",
      createdAt: NOW,
    });
    await makeEntry({
      userId: author,
      runId: privateRun,
      audience: "private",
      createdAt: NOW + 1,
    });

    const page = await followingFeed(follower);
    const entryIds = page.items.map((item) => item.entryId);
    expect(entryIds).toContain(publicEntry);
    expect(entryIds).toHaveLength(1);
  });

  it("never shows a private entry on the author's other-profile view", async () => {
    const author = await makeVerifiedUser();
    const publicRun = await makeRun({ userId: author });
    const privateRun = await makeRun({ userId: author });
    const publicEntry = await makeEntry({
      userId: author,
      runId: publicRun,
      audience: "runners",
    });
    await makeEntry({ userId: author, runId: privateRun, audience: "private" });

    const profile = await otherProfile(author, await makeUser());
    const entryIds = profile?.recentPublicEntries.map((e) => e.entryId) ?? [];
    expect(entryIds).toEqual([publicEntry]);
  });

  it("never counts a private entry in the consensus aggregate", async () => {
    const author = await makeUser();
    // A location/time no other test in this file touches, so a shared D1
    // instance across `it()` blocks can't spuriously collide cache keys.
    const lat = 61.22;
    const lng = -149.9;
    const privateRun = await makeRun({
      userId: author,
      lat,
      lng,
      startedAt: NOW,
    });
    const item = await makeItem({ userId: author, category: "top" });
    await makeEntry({
      userId: author,
      runId: privateRun,
      audience: "private",
      createdAt: NOW,
      itemIds: [item],
    });
    await makeObservation({
      lat,
      lng,
      startedAt: NOW,
      tempC: 10,
      feelsLikeC: 9,
    });

    const result = await matchTally(
      pointConditions({ tempC: 10, feelsLikeC: 9 }),
      NOW - 72 * 3600,
    );
    expect(result.runners).toBe(0);
  });

  it("never shows another viewer a public entry's per-item flags", async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const runId = await makeRun({ userId: owner });
    const item = await makeItem({ userId: owner });
    const entryId = await makeEntry({
      userId: owner,
      runId,
      audience: "runners",
      itemIds: [item],
    });
    await submitVerdict(
      {
        seenRevision: await revisionOf(entryId),
        userId: owner,
        entryId,
        verdict: 1,
        audience: "runners",
        tags: [],
        itemFlags: [{ itemId: item, flag: "too_much" }],
      },
      purgePublicPages,
    );

    const asOwner = await getEntryDetail(entryId, owner);
    expect(asOwner?.items[0]?.flag).toBe("too_much");

    const asStranger = await getEntryDetail(entryId, stranger);
    expect(asStranger?.items[0]?.flag).toBeUndefined();

    const asAnonymous = await getEntryDetail(entryId, undefined);
    expect(asAnonymous?.items[0]?.flag).toBeUndefined();
  });
});
