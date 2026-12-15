import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  entryPhotos,
  moderationActions,
  outbox,
  publicPhotos,
  takedownBlocks,
  takedownRequests,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { scopeOfTags, type PurgeTags } from "../../src/lib/cache-tags";
import { entryPhotoKeyFor } from "../../src/lib/entry-photo-key";
import { removalRequestNotice } from "../../src/lib/contracts/takedown";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { readOutboxRow } from "../../src/lib/sql/outbox";
import {
  newPublicPhotoKey,
  PUBLIC_PHOTOS_ORIGIN,
  publicPhotoUrl,
} from "../../src/lib/public-photos";
import { requestAccountDeletion } from "../../src/modules/account/data/deletion";
import { deleteRun, deleteRuns } from "../../src/modules/feed";
import {
  deleteEntryPhoto,
  retractEntry,
} from "../../src/modules/feed/entries/retract";
import { submitVerdict } from "../../src/modules/feed/entries/entries";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import { decideRemovalRequest } from "../../src/modules/feed/moderation/removal-requests";
import {
  syncPublicPhotos,
  type PublicPhotoDeps,
} from "../../src/modules/ops/public-web/public-photos";
import { mintReceiptConfirmToken } from "../../src/modules/safety/takedowns";
import { banUser } from "../../src/modules/safety/runners/bans";
import {
  blockAndDeclineAll,
  confirmTakedownRequest,
  fileTakedownRequest,
  pendingTakedownRequests,
} from "../../src/modules/safety/takedowns/takedown-requests";
import { fileReport } from "../../src/modules/safety/reports/reports";
import { noPurge } from "../purge-spy";
import { oweInCore } from "../queue-fakes";
import { oweInCoreWhere } from "../../src/modules/ops/outbox/owe-in-core";

import {
  makeEntry,
  makeRun,
  makeVerifiedUser,
  resetSafetyTables,
  shownRequestOf,
  shownBlockOf,
} from "./helpers";
import { revisionOf } from "../feed/helpers";
import { limitsOff } from "../limits-posture";

/**
 * Design 163 step 8, the legal review's ask: every path that takes a kit
 * or its photo off the open web deletes the photo's public copy, and
 * purges the page that showed it. Each path runs as production wires it:
 * its purge is `purgeAndSync`'s shape, recording the tags and running the
 * public photo reconcile for what they name, against the real buckets.
 */
const core = () => primaryCoreDb();

const quiet = vi.fn();

function deps(): PublicPhotoDeps {
  return {
    db: core(),
    media: env.MEDIA,
    bucket: env.PUBLIC_PHOTOS,
    isPublishing: true,
    newKey: newPublicPhotoKey,
    report: quiet,
  };
}

/**
The purge as the Worker wires it, with what each call named, and its syncs.
*/
function wiredPurge() {
  const calls: string[][] = [];
  const syncs: Promise<number>[] = [];
  const purge: PurgeTags = (tags) => {
    calls.push([...tags]);
    syncs.push(syncPublicPhotos(deps(), scopeOfTags(tags)));
  };
  return { purge, calls, settled: () => Promise.all(syncs) };
}

interface Copied {
  readonly userId: string;
  readonly runId: string;
  readonly entryId: string;
  readonly photoId: string;
  readonly key: string;
}

/**
A PUBLIC kit with a screened photo, copied to the public bucket.
*/
async function copied(): Promise<Copied> {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience: "world" });
  const photoId = newUlid();
  const photoKey = entryPhotoKeyFor(userId, entryId, photoId);
  await env.MEDIA.put(photoKey, new Uint8Array([0xff, 0xd8, 0xff]), {
    httpMetadata: { contentType: "image/jpeg" },
  });
  await core().insert(entryPhotos).values({
    id: photoId,
    entryId,
    photoKey,
    position: 0,
    screenStatus: "pass",
  });
  await syncPublicPhotos(deps(), { entryIds: [entryId], runnerIds: [] });
  const [copy] = await core()
    .select()
    .from(publicPhotos)
    .where(eq(publicPhotos.photoId, photoId));
  const key = copy?.key ?? "";
  expect(await env.PUBLIC_PHOTOS.head(key)).not.toBeNull();
  return { userId, runId, entryId, photoId, key };
}

async function expectWithdrawn(copy: Copied): Promise<void> {
  expect(await env.PUBLIC_PHOTOS.head(copy.key)).toBeNull();
  expect(await core().select().from(publicPhotos)).toStrictEqual([]);
}

function kitTags(copy: Copied): string[] {
  return [`entry:${copy.entryId}`, `runner:${copy.userId}`];
}

function desk(
  action: "remove" | "quarantine" | "takedown",
  subject: "entry" | "photo",
  copy: Copied,
  purge: PurgeTags,
) {
  return moderateContent(
    core(),
    {
      actorId: "moderator",
      action,
      subjectType: subject,
      subjectId: subject === "entry" ? copy.entryId : copy.photoId,
      reason: action === "takedown" ? "copyright" : "explicit",
    },
    quiet,
    purge,
  );
}

function requestRemoval(
  location: string,
  purge: PurgeTags,
  email = `${newUlid().toLowerCase()}@example.com`,
) {
  return fileTakedownRequest(
    core(),
    {
      email,
      signature: "Sam Runner",
      location,
      description: "",
      isAttested: true,
      idempotencyKey: newUlid(),
      attempt: { token: "token" },
      remoteIp: "203.0.113.9",
      posture: limitsOff(),
    },
    {
      verify: () => Promise.resolve({ ok: true }),
      oweWhere: oweInCoreWhere,
      purge,
    },
  );
}

function reportFor(
  subjectType: "entry" | "photo",
  subjectId: string,
  purge: PurgeTags,
) {
  return fileReport(
    { reporterId: newUlid(), subjectType, subjectId, reason: "intimate" },
    oweInCore,
    purge,
  );
}

beforeEach(async () => {
  await resetSafetyTables();
  await core().delete(takedownRequests);
  await core().delete(takedownBlocks);
  const listed = await env.PUBLIC_PHOTOS.list();
  const keys = listed.objects.map((object) => object.key);
  if (keys.length > 0) await env.PUBLIC_PHOTOS.delete(keys);
});

describe("a takedown deletes the public copy and purges the page", () => {
  it.each<[string, (copy: Copied, purge: PurgeTags) => Promise<unknown>]>([
    [
      "the Desk removes the kit",
      (copy, purge) => desk("remove", "entry", copy, purge),
    ],
    [
      "the Desk removes the photo",
      (copy, purge) => desk("remove", "photo", copy, purge),
    ],
    [
      "the Desk quarantines the kit as suspected CSAM",
      (copy, purge) => desk("quarantine", "entry", copy, purge),
    ],
    [
      "the Desk quarantines the photo as suspected CSAM",
      (copy, purge) => desk("quarantine", "photo", copy, purge),
    ],
    [
      "a copyright notice holds the kit",
      (copy, purge) => desk("takedown", "entry", copy, purge),
    ],
    [
      "a copyright notice holds the photo",
      (copy, purge) => desk("takedown", "photo", copy, purge),
    ],
    [
      "a removal request holds the kit by its public link",
      (copy, purge) =>
        requestRemoval(`https://dialed.run/kit/${copy.entryId}`, purge),
    ],
    [
      "a removal request holds the photo by its public copy's URL",
      (copy, purge) =>
        requestRemoval(publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, copy.key), purge),
    ],
    [
      "a removal request holds the photo",
      (copy, purge) =>
        requestRemoval(
          `https://dialed.run/feed/photo/entries/${copy.userId}/${copy.entryId}/${copy.photoId}`,
          purge,
        ),
    ],
  ])("when %s", async (_label, takeDown) => {
    const copy = await copied();
    const wired = wiredPurge();

    await takeDown(copy, wired.purge);
    await wired.settled();

    await expectWithdrawn(copy);
    expect(wired.calls).toStrictEqual([kitTags(copy)]);
  });
});

describe("every other retraction deletes the public copy", () => {
  it.each<[string, (copy: Copied, purge: PurgeTags) => Promise<unknown>]>([
    [
      "the runner takes the kit off PUBLIC",
      async (copy, purge) =>
        submitVerdict(
          {
            seenRevision: await revisionOf(copy.entryId),
            userId: copy.userId,
            entryId: copy.entryId,
            verdict: 0,
            audience: "runners",
            tags: [],
            itemFlags: [],
          },
          purge,
        ),
    ],
    [
      "the runner deletes the kit",
      (copy, purge) =>
        retractEntry(core(), copy.userId, copy.entryId, quiet, purge),
    ],
    [
      "the runner deletes the run",
      (copy, purge) => deleteRun(core(), copy.userId, copy.runId, quiet, purge),
    ],
    [
      "the runner deletes the photo",
      (copy, purge) =>
        deleteEntryPhoto(core(), copy.userId, copy.photoId, quiet, purge),
    ],
    [
      "a report hides the kit",
      (copy, purge) => reportFor("entry", copy.entryId, purge),
    ],
    [
      "a report hides the photo",
      (copy, purge) => reportFor("photo", copy.photoId, purge),
    ],
  ])("when %s", async (_label, takeBack) => {
    const copy = await copied();
    const wired = wiredPurge();

    await takeBack(copy, wired.purge);
    await wired.settled();

    await expectWithdrawn(copy);
    expect(wired.calls).toStrictEqual([kitTags(copy)]);
  });

  it.each<[string, (copy: Copied, purge: PurgeTags) => Promise<unknown>]>([
    [
      "the runner is banned",
      (copy, purge) =>
        banUser(
          {
            userId: copy.userId,
            reason: "spam",
            rule: "spam",
            bannedBy: "moderator",
          },
          purge,
        ),
    ],
    [
      "the runner asks to leave",
      (copy, purge) =>
        requestAccountDeletion(
          core(),
          {
            userId: copy.userId,
            currentPassword: undefined,
            checkPassword: vi.fn(),
            signedInAt: nowSeconds(),
            idempotencyKey: newUlid(),
          },
          {
            keepAlive: quiet,
            report: quiet,
            settle: () => Promise.resolve(),
            disconnectStrava: () => Promise.resolve(),
            purgeFor: () => purge,
          },
        ),
    ],
    [
      "the account is deleted",
      (copy, purge) => deleteRuns(core(), copy.userId, "all", quiet, purge),
    ],
  ])("when %s", async (_label, takeAway) => {
    const copy = await copied();
    const wired = wiredPurge();

    await takeAway(copy, wired.purge);
    await wired.settled();

    await expectWithdrawn(copy);
    expect(wired.calls).toStrictEqual([[`runner:${copy.userId}`]]);
  });
});

const receipt = z.object({ confirmRequestId: z.string() }).loose();

/**
The confirm link's token: the receipt is owed with its request (SA-L18),
and the token is minted as it is sent, which is what this does.
*/
async function confirmTokenFor(requestId: string): Promise<string> {
  const rows = await core()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.dedupeKey, `removal_request_received:${requestId}`));
  const read = readOutboxRow("email", rows[0]?.payload ?? "");
  if (!read.ok) throw new Error(read.problem);
  const owed = z
    .object({ email: z.object({ template: receipt }) })
    .loose()
    .parse(read.message.payload);
  const token = await mintReceiptConfirmToken(
    core(),
    owed.email.template.confirmRequestId,
  );
  if (token === undefined) throw new Error("the request no longer waits");
  return token;
}

async function photoStatus(photoId: string) {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId));
  return row?.status;
}

async function requestFor(location: string) {
  const [row] = await core()
    .select()
    .from(takedownRequests)
    .where(eq(takedownRequests.location, location));
  if (row === undefined) throw new Error("no request filed");
  return row;
}

/**
A request filed with the photo's public copy's URL, settled: the copy is gone.
*/
async function filedByCopyUrl() {
  const copy = await copied();
  const wired = wiredPurge();
  const location = publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, copy.key);
  await requestRemoval(location, wired.purge);
  await wired.settled();
  await expectWithdrawn(copy);
  return { copy, request: await requestFor(location) };
}

/**
 * The request as a Take it down's first batch leaves it: its photo
 * taken down and the notice recorded, its claim not landed yet.
 */
async function takenDownUnclaimed() {
  const { copy, request } = await filedByCopyUrl();
  await moderateContent(core(), {
    actorId: "op-two",
    action: "takedown",
    subjectType: "photo",
    subjectId: copy.photoId,
    reason: "intimate",
    notice: removalRequestNotice(request.id),
  });
  return request;
}

describe("a public copy's request whose Take it down's takedown has landed", () => {
  it("refuses a Decline, though its photo no longer reads", async () => {
    const request = await takenDownUnclaimed();
    expect(
      await decideRemovalRequest(core(), "op-one", request.id, {
        shown: await shownRequestOf(request.id),
        outcome: "declined",
        reason: "Not you",
      }),
    ).toBe("already_decided");
    const after = await requestFor(request.location);
    expect(after.status).toBe("pending");
  });

  it("is declined by no block, though its photo no longer reads", async () => {
    const request = await takenDownUnclaimed();
    expect(
      await blockAndDeclineAll(core(), "op-one", {
        requestId: request.id,
        shown: await shownBlockOf(request.id),
      }),
    ).toStrictEqual({ status: "decided" });
    const after = await requestFor(request.location);
    expect(after.status).toBe("pending");
    expect(await core().select().from(takedownBlocks)).toStrictEqual([]);
  });
});

describe("a removal request naming a public copy's URL", () => {
  it.each([
    [
      "a key no copy has",
      () => publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, newPublicPhotoKey()),
    ],
    ["another host", (key: string) => `https://dialed.run/${key}`],
  ])("names nothing for %s", async (_label, linkTo) => {
    const copy = await copied();
    const wired = wiredPurge();
    const location = linkTo(copy.key);

    await requestRemoval(location, wired.purge);
    await wired.settled();

    const filed = await requestFor(location);
    expect(filed.subjectType).toBeNull();
    expect(filed.subjectId).toBeNull();
    expect(filed.heldAt).toBeNull();
    expect(await photoStatus(copy.photoId)).toBe("pass");
    expect(await env.PUBLIC_PHOTOS.head(copy.key)).not.toBeNull();
    expect(wired.calls).toStrictEqual([]);
  });

  it("records the photo, which Review shows with its kit once the copy is gone", async () => {
    const { copy, request } = await filedByCopyUrl();
    const other = await filedByCopyUrl();

    expect(request).toMatchObject({
      subjectType: "photo",
      subjectId: copy.photoId,
      holdState: "held",
    });
    expect(await photoStatus(copy.photoId)).toBe("hidden_pending_review");
    const listed = await pendingTakedownRequests(core());
    // Each request its own photo, however many are listed.
    expect(new Map(listed.map((row) => [row.id, row.subject]))).toStrictEqual(
      new Map([
        [
          request.id,
          {
            subjectType: "photo",
            subjectId: copy.photoId,
            entryId: copy.entryId,
          },
        ],
        [
          other.request.id,
          {
            subjectType: "photo",
            subjectId: other.copy.photoId,
            entryId: other.copy.entryId,
          },
        ],
      ]),
    );
  });

  it("is taken down by the operator's Remove", async () => {
    const { copy, request } = await filedByCopyUrl();

    await decideRemovalRequest(core(), "op-one", request.id, {
      shown: await shownRequestOf(request.id),
      outcome: "removed",
    });

    const [action] = await core()
      .select()
      .from(moderationActions)
      .where(eq(moderationActions.subjectId, copy.photoId));
    expect(action).toMatchObject({ action: "takedown", subjectType: "photo" });
  });

  it("is given back by a Decline, and by block-and-decline", async () => {
    const declined = await filedByCopyUrl();
    const blocked = await filedByCopyUrl();

    await decideRemovalRequest(core(), "op-one", declined.request.id, {
      shown: await shownRequestOf(declined.request.id),
      outcome: "declined",
      reason: "it is a photo of shoes",
    });
    await blockAndDeclineAll(core(), "op-one", {
      requestId: blocked.request.id,
      shown: await shownBlockOf(blocked.request.id),
    });

    expect(await photoStatus(declined.copy.photoId)).toBe("pending");
    expect(await photoStatus(blocked.copy.photoId)).toBe("pending");
  });

  it("names nothing once its photo is gone, and the pending list still reads", async () => {
    const { copy } = await filedByCopyUrl();
    await core().delete(entryPhotos).where(eq(entryPhotos.id, copy.photoId));

    const [listed] = await pendingTakedownRequests(core());
    expect(listed?.subject).toBeUndefined();
  });

  it("holds the photo at the confirm, for a request past the cap", async () => {
    const email = "me@example.com";
    for (let sent = 0; sent < 2; sent += 1) {
      const other = await copied();
      await requestRemoval(
        `https://dialed.run/kit/${other.entryId}`,
        noPurge,
        email,
      );
    }
    const copy = await copied();
    const location = publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, copy.key);
    await requestRemoval(location, noPurge, email);
    const request = await requestFor(location);
    expect(request).toMatchObject({
      holdState: "confirm",
      subjectType: "photo",
      subjectId: copy.photoId,
    });
    expect(await photoStatus(copy.photoId)).toBe("pass");
    const wired = wiredPurge();

    expect(
      await confirmTakedownRequest(core(), await confirmTokenFor(request.id), {
        oweWhere: oweInCoreWhere,
        purge: wired.purge,
      }),
    ).toBe("confirmed");
    expect(await requestFor(location)).toMatchObject({ holdState: "held" });
    await wired.settled();

    expect(await photoStatus(copy.photoId)).toBe("hidden_pending_review");
    expect(await env.PUBLIC_PHOTOS.head(copy.key)).toBeNull();
    expect(wired.calls).toStrictEqual([kitTags(copy)]);
  });
});

describe("a public copy's removal whose first attempt ended after its takedown", () => {
  it("holds a press under a fresh key to the page, once the photo another attempt took down is gone", async () => {
    const copy = await copied();
    const location = publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, copy.key);
    await requestRemoval(location, noPurge, "me@example.com");
    const request = await requestFor(location);
    const shown = await shownRequestOf(request.id);
    await moderateContent(core(), {
      actorId: "op-one",
      action: "takedown",
      subjectType: "photo",
      subjectId: copy.photoId,
      reason: "intimate",
      notice: removalRequestNotice(request.id),
      actionId: newUlid(),
    });
    await confirmTakedownRequest(core(), await confirmTokenFor(request.id), {
      oweWhere: oweInCoreWhere,
      purge: noPurge,
    });

    await expect(
      decideRemovalRequest(core(), "op-one", request.id, {
        shown,
        outcome: "removed",
        idempotencyKey: newUlid(),
      }),
    ).rejects.toHaveProperty("message", "This changed since the page loaded.");
    expect(await requestFor(location)).toMatchObject({ status: "pending" });
  });

  it("decides it on a repeat of the press once the requester has confirmed, and tells them", async () => {
    const email = "me@example.com";
    for (let sent = 0; sent < 2; sent += 1) {
      const other = await copied();
      await requestRemoval(
        `https://dialed.run/kit/${other.entryId}`,
        noPurge,
        email,
      );
    }
    const copy = await copied();
    const location = publicPhotoUrl(PUBLIC_PHOTOS_ORIGIN, copy.key);
    await requestRemoval(location, noPurge, email);
    const request = await requestFor(location);
    const shown = await shownRequestOf(request.id);
    const idempotencyKey = newUlid();
    // The first attempt's takedown lands, and the Worker goes before its
    // claim.
    await moderateContent(core(), {
      actorId: "op-one",
      action: "takedown",
      subjectType: "photo",
      subjectId: copy.photoId,
      reason: "intimate",
      notice: removalRequestNotice(request.id),
      actionId: idempotencyKey,
    });
    await confirmTakedownRequest(core(), await confirmTokenFor(request.id), {
      oweWhere: oweInCoreWhere,
      purge: noPurge,
    });

    expect(
      await decideRemovalRequest(core(), "op-one", request.id, {
        shown,
        outcome: "removed",
        idempotencyKey,
      }),
    ).toBe("decided");

    expect(await requestFor(location)).toMatchObject({
      status: "removed",
      resolvedBy: "op-one",
    });
    expect(
      await core()
        .select({ id: outbox.id })
        .from(outbox)
        .where(eq(outbox.dedupeKey, `removal_request_decided:${request.id}`)),
    ).toHaveLength(1);
  });
});
