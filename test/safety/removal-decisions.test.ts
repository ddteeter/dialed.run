import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { z } from "zod";

import {
  entryPhotos,
  moderationActions,
  notifications,
  outbox,
  outfitEntries,
  reviewQueue,
  takedownRequests,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { ControlRefusal } from "../../src/lib/control-refusal";
import { newUlid } from "../../src/lib/ids";
import { readOutboxRow } from "../../src/lib/sql/outbox";
import { removalRequestNotice } from "../../src/lib/contracts/takedown";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import { decideRemovalRequest } from "../../src/modules/feed/moderation/removal-requests";
import { resolveReview } from "../../src/modules/safety/review";
import { declineLapsedRequests } from "../../src/modules/safety/takedowns";
import {
  blockAndDeclineAll,
  fileTakedownRequest,
  pendingTakedownRequests,
} from "../../src/modules/safety/takedowns/takedown-requests";
import { releaseHolds } from "../../src/modules/safety/review/release";
import { nowSeconds } from "../../src/lib/now";
import {
  HIDDEN_NOTICE,
  KEPT_NOTICE,
} from "../../src/modules/safety/notices/notice-copy";
import { queriesDuring } from "../d1-spy";
import { noPurge } from "../purge-spy";
import { oweInCoreWhere } from "../../src/modules/ops/outbox/owe-in-core";

import {
  makeEntry,
  makeRun,
  makeUser,
  resetSafetyTables,
  shownBlockOf,
  shownRequestOf,
} from "./helpers";
import { limitsOff } from "../limits-posture";

/**
 * An operator's decision on a `/takedown` request (design 136, D-117):
 * take the kit down and tell the requester, or decline with a reason and
 * tell them that — exactly once either way.
 */
const NOW = 1_800_000_000;

const NOT_SET = z.null().parse(JSON.parse("null"));

function core() {
  return primaryCoreDb();
}

async function sharedEntry(): Promise<string> {
  const author = await makeUser();
  const runId = await makeRun({ userId: author });
  return makeEntry({ userId: author, runId, audience: "runners" });
}

async function seedRequest(
  subject: { subjectType: "entry" | "photo"; subjectId: string } | undefined,
): Promise<string> {
  const id = newUlid();
  await core()
    .insert(takedownRequests)
    .values({
      id,
      requesterEmail: "sam@example.com",
      signature: "Sam Runner",
      location:
        subject === undefined
          ? "a photo on a site that is not ours"
          : `https://dialed.run/feed/entry/${subject.subjectId}`,
      subjectType: subject?.subjectType,
      subjectId: subject?.subjectId,
      dueAt: NOW + 172_800,
      createdAt: NOW,
      idempotencyKey: newUlid(),
    });
  return id;
}

async function requestRow(id: string) {
  const [row] = await core()
    .select()
    .from(takedownRequests)
    .where(eq(takedownRequests.id, id));
  return row;
}

const told = z.object({
  dedupeKey: z.string(),
  email: z.object({ to: z.unknown(), template: z.unknown() }),
});

async function emailsToSam() {
  const rows = await core()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "email"));
  return rows
    .map((row) => {
      const read = readOutboxRow("email", row.payload);
      if (!read.ok) throw new Error(read.problem);
      return told.parse(read.message.payload);
    })
    .filter((email) =>
      JSON.stringify(email.email.to).includes("sam@example.com"),
    );
}

beforeEach(async () => {
  await resetSafetyTables();
  await core().delete(takedownRequests);
});

describe("taking it down", () => {
  it("takes the kit down as an intimate image, marks the request, and tells the requester once", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown: await shownRequestOf(id), outcome: "removed" },
        NOW,
      ),
    ).toBe("decided");

    const [entry] = await core()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry).toBeUndefined();
    const [action] = await core()
      .select()
      .from(moderationActions)
      .where(eq(moderationActions.subjectId, entryId));
    expect(action).toMatchObject({
      action: "takedown",
      actorId: "op-one",
      reason: `it's an intimate image shared without consent — removal request ${id}`,
    });
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedAt: NOW,
      resolvedBy: "op-one",
    });
    const decided = await requestRow(id);
    expect(decided?.declineReason).toBeNull();
    expect(await emailsToSam()).toStrictEqual([
      {
        dedupeKey: `removal_request_decided:${id}`,
        email: {
          to: { address: "sam@example.com" },
          template: { kind: "removal_request_decided", outcome: "removed" },
        },
      },
    ]);
  });

  it("marks a request whose link was not ours, taking nothing down", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest(undefined);

    await decideRemovalRequest(
      core(),
      "op-one",
      id,
      { shown: await shownRequestOf(id), outcome: "removed" },
      NOW,
    );

    const row = await requestRow(id);
    expect(row?.status).toBe("removed");
    const [entry] = await core()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry).toBeDefined();
  });

  it("finishes a decision whose takedown already landed, as a retry would", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await core().delete(outfitEntries).where(eq(outfitEntries.id, entryId));

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown: await shownRequestOf(id), outcome: "removed" },
        NOW,
      ),
    ).toBe("decided");
    const row = await requestRow(id);
    expect(row?.status).toBe("removed");
  });
});

describe("declining", () => {
  it("keeps the kit, records the reason, and sends it to the requester", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });

    await decideRemovalRequest(
      core(),
      "op-two",
      id,
      {
        shown: await shownRequestOf(id),
        outcome: "declined",
        reason: "it is a photo of shoes",
      },
      NOW,
    );

    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      declineReason: "it is a photo of shoes",
      resolvedAt: NOW,
      resolvedBy: "op-two",
    });
    const [entry] = await core()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry).toBeDefined();
    expect(await emailsToSam()).toStrictEqual([
      {
        dedupeKey: `removal_request_decided:${id}`,
        email: {
          to: { address: "sam@example.com" },
          template: {
            kind: "removal_request_decided",
            outcome: "declined",
            reason: "it is a photo of shoes",
          },
        },
      },
    ]);
  });
});

describe("a request already decided, or never made", () => {
  it("answers a second decision without writing or sending anything", async () => {
    const id = await seedRequest(undefined);
    await decideRemovalRequest(
      core(),
      "op-one",
      id,
      { shown: await shownRequestOf(id), outcome: "removed" },
      NOW,
    );

    expect(
      await decideRemovalRequest(
        core(),
        "op-two",
        id,
        { shown: await shownRequestOf(id), outcome: "declined", reason: "no" },
        NOW + 60,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedBy: "op-one",
    });
    expect(await emailsToSam()).toHaveLength(1);
  });

  it("says not found for an id nobody filed", async () => {
    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        newUlid(),
        { shown: { isConfirmed: false }, outcome: "removed" },
        NOW,
      ),
    ).toBe("not_found");
  });
});

/**
 * Round 35 #58e: a request whose link is ours hides it at once, as a W1
 * report of the reason does; a Decline gives it back.
 */
const deps = {
  verify: () => Promise.resolve({ ok: true }),
  oweWhere: oweInCoreWhere,
  purge: noPurge,
};

async function file(location: string): Promise<string> {
  await fileTakedownRequest(
    core(),
    {
      email: "sam@example.com",
      signature: "Sam Runner",
      location,
      description: "",
      isAttested: true,
      idempotencyKey: newUlid(),
      attempt: { token: "token" },
      remoteIp: undefined,
      posture: limitsOff(),
    },
    deps,
    NOW,
  );
  const [row] = await core()
    .select({ id: takedownRequests.id })
    .from(takedownRequests)
    .where(eq(takedownRequests.location, location));
  if (row === undefined) throw new Error("no request filed");
  return row.id;
}

async function entryStatus(entryId: string) {
  const [row] = await core()
    .select({ status: outfitEntries.moderationStatus })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.status;
}

async function photoOn(
  entryId: string,
  screenStatus: "pending" | "pass" | "flagged",
): Promise<string> {
  const id = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id,
      entryId,
      photoKey: `entries/u/${entryId}/${id}`,
      position: 0,
      screenStatus,
    });
  return id;
}

async function photoStatus(id: string) {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, id));
  return row?.status;
}

async function decline(id: string) {
  return decideRemovalRequest(
    core(),
    "op-one",
    id,
    { shown: await shownRequestOf(id), outcome: "declined", reason: "shoes" },
    NOW,
  );
}

const entryLink = (entryId: string) =>
  `https://dialed.run/feed/entry/${entryId}`;
const photoLink = (entryId: string, photoId: string) =>
  `https://dialed.run/feed/photo/entries/u/${entryId}/${photoId}`;

describe("the kit Review sends the operator to (SA-M24)", () => {
  it("is the kit a named photo is on, not the kit its link names", async () => {
    const kitB = await sharedEntry();
    const photoId = await photoOn(kitB, "pass");
    const kitA = await sharedEntry();
    await file(photoLink(kitA, photoId));

    const [request] = await pendingTakedownRequests(core(), NOW);
    expect(request?.subject).toStrictEqual({
      subjectType: "photo",
      subjectId: photoId,
      entryId: kitB,
    });
    expect(request?.subjectPhotoKey).toBe(`entries/u/${kitB}/${photoId}`);
  });

  it("is the link's kit for a kit, and for a photo gone since", async () => {
    const kit = await sharedEntry();
    await file(entryLink(kit));
    const gone = await sharedEntry();
    const photoId = await photoOn(gone, "pass");
    await file(photoLink(gone, photoId));
    await core().delete(entryPhotos).where(eq(entryPhotos.id, photoId));

    const listed = await pendingTakedownRequests(core(), NOW);
    const subjects = listed.map((request) => request.subject);
    expect(listed.map((request) => request.subjectPhotoKey)).toStrictEqual([
      undefined,
      undefined,
    ]);
    expect(subjects).toContainEqual({
      subjectType: "entry",
      subjectId: kit,
      entryId: kit,
    });
    expect(subjects).toContainEqual({
      subjectType: "photo",
      subjectId: photoId,
      entryId: gone,
    });
  });
});

/**
 * A review row open on a subject, for a reason that is not the request.
 */
async function openRow(
  subjectType: "entry" | "photo",
  subjectId: string,
  source: "reports" | "classifier",
): Promise<string> {
  const id = newUlid();
  await core().insert(reviewQueue).values({
    id,
    subjectType,
    subjectId,
    source,
    status: "pending",
    createdAt: nowSeconds(),
    openedAt: nowSeconds(),
  });
  return id;
}

async function rowStatus(id: string) {
  const [row] = await core()
    .select({ status: reviewQueue.status })
    .from(reviewQueue)
    .where(eq(reviewQueue.id, id));
  return row?.status;
}

async function keptNoticesFor(subjectId: string) {
  return core()
    .select({ kind: notifications.kind })
    .from(notifications)
    .where(
      and(
        eq(notifications.subjectId, subjectId),
        eq(notifications.kind, "content_kept"),
      ),
    );
}

describe("an Approve on a subject a request holds (SA-M23)", () => {
  it("settles a classifier row and leaves the photo hidden until the request is decided", async () => {
    const entryId = await sharedEntry();
    const photoId = await photoOn(entryId, "pass");
    const rowId = await openRow("photo", photoId, "classifier");
    const id = await file(photoLink(entryId, photoId));

    expect(await resolveReview(rowId, "op-one", "approve")).toBe("resolved");

    expect(await rowStatus(rowId)).toBe("approved");
    expect(await photoStatus(photoId)).toBe("hidden_pending_review");
    // Nobody tells the author it was left up while it is still hidden.
    expect(await keptNoticesFor(photoId)).toStrictEqual([]);
    await decline(id);
    expect(await photoStatus(photoId)).toBe("pending");
  });

  it("leaves a kit hidden on a reports row's Approve", async () => {
    const entryId = await sharedEntry();
    const rowId = await openRow("entry", entryId, "reports");
    await file(entryLink(entryId));

    await resolveReview(rowId, "op-one", "approve");

    expect(await rowStatus(rowId)).toBe("approved");
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await keptNoticesFor(entryId)).toStrictEqual([]);
  });

  it("leaves it hidden through a burst release of the row's cause", async () => {
    const entryId = await sharedEntry();
    const photoId = await photoOn(entryId, "pass");
    const rowId = await openRow("photo", photoId, "classifier");
    await file(photoLink(entryId, photoId));

    await releaseHolds("classifier", nowSeconds() - 60, "op-one");

    expect(await rowStatus(rowId)).toBe("approved");
    expect(await photoStatus(photoId)).toBe("hidden_pending_review");
  });

  it("is held back only by a pending request that hid this very subject", async () => {
    const entryId = await sharedEntry();
    const other = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "hidden_pending_review" })
      .where(eq(outfitEntries.id, entryId));
    // One that hid nothing (blocked, say), one decided, one on another kit.
    await seedRequest({ subjectType: "entry", subjectId: entryId });
    const decided = await seedRequest({
      subjectType: "entry",
      subjectId: entryId,
    });
    await core()
      .update(takedownRequests)
      .set({ status: "declined", heldAt: NOW })
      .where(eq(takedownRequests.id, decided));
    const elsewhere = await seedRequest({
      subjectType: "entry",
      subjectId: other,
    });
    await core()
      .update(takedownRequests)
      .set({ heldAt: NOW })
      .where(eq(takedownRequests.id, elsewhere));
    const rowId = await openRow("entry", entryId, "reports");

    await resolveReview(rowId, "op-one", "approve");

    expect(await entryStatus(entryId)).toBe("ok");
    expect(await keptNoticesFor(entryId)).toStrictEqual([
      { kind: "content_kept" },
    ]);
  });
});

describe("the hold a request puts on what it names", () => {
  it("hides a public kit at once, and a Decline gives it back", async () => {
    const entryId = await sharedEntry();
    const id = await file(entryLink(entryId));
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");

    await decline(id);
    expect(await entryStatus(entryId)).toBe("ok");
  });

  it("hides a photo, screened or not, and gives it back unscreened", async () => {
    const entryId = await sharedEntry();
    for (const screened of ["pass", "pending"] as const) {
      const photoId = await photoOn(entryId, screened);
      const id = await file(photoLink(entryId, photoId));
      expect(await photoStatus(photoId)).toBe("hidden_pending_review");
      await decline(id);
      // Back to `pending`, never `pass`, as an approval leaves it.
      expect(await photoStatus(photoId)).toBe("pending");
    }
  });

  it("never touches a removed kit or a flagged photo", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));
    const photoId = await photoOn(entryId, "flagged");
    await file(entryLink(entryId));
    await file(photoLink(entryId, photoId));
    expect(await entryStatus(entryId)).toBe("removed");
    expect(await photoStatus(photoId)).toBe("flagged");
  });

  it.each(["pending", "reviewing"] as const)(
    "keeps it hidden after a Decline while a review row is open on it, %s",
    async (status) => {
      const entryId = await sharedEntry();
      const id = await file(entryLink(entryId));
      await core().insert(reviewQueue).values({
        id: newUlid(),
        subjectType: "entry",
        subjectId: entryId,
        source: "reports",
        status,
        createdAt: NOW,
      });
      await decline(id);
      expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    },
  );

  it("declines a link that is not ours, with nothing to give back", async () => {
    const id = await file("https://elsewhere.example/img");
    expect(await decline(id)).toBe("decided");
    const [row] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, id));
    expect(row?.status).toBe("declined");
  });

  it("gives it back once a settled review row is all that is left", async () => {
    const entryId = await sharedEntry();
    const id = await file(entryLink(entryId));
    await core().insert(reviewQueue).values({
      id: newUlid(),
      subjectType: "entry",
      subjectId: entryId,
      source: "reports",
      status: "approved",
      createdAt: NOW,
    });
    await decline(id);
    expect(await entryStatus(entryId)).toBe("ok");
  });

  it("keeps it hidden after a Decline while another request for it is pending", async () => {
    const entryId = await sharedEntry();
    const first = await file(entryLink(entryId));
    await file(`${entryLink(entryId)}/`);
    await decline(first);
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("gives back nothing when the Decline's claim did not land", async () => {
    // Another operator took it down first: the request is no longer the
    // one this decision declined, so nothing comes back.
    const entryId = await sharedEntry();
    const id = await file(entryLink(entryId));
    await core()
      .update(takedownRequests)
      .set({ status: "removed", resolvedAt: NOW })
      .where(eq(takedownRequests.id, id));
    expect(await decline(id)).toBe("already_decided");
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("hides nothing for a link that is not ours", async () => {
    const entryId = await sharedEntry();
    await file("https://elsewhere.example/img");
    expect(await entryStatus(entryId)).toBe("ok");
  });
});

/**
The author of a kit, and the hide notices they hold: kind, subject, body, read.
*/
async function authorOf(entryId: string): Promise<string> {
  const [row] = await core()
    .select({ userId: outfitEntries.userId })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  if (row === undefined) throw new Error("no kit");
  return row.userId;
}

async function hideNoticesFor(userId: string) {
  return core()
    .select({
      kind: notifications.kind,
      subjectId: notifications.subjectId,
      body: notifications.body,
      read: notifications.read,
    })
    .from(notifications)
    .where(eq(notifications.userId, userId));
}

const byId = (one: string, other: string) => one.localeCompare(other);

describe("the author's notice of a request's hold (R-163)", () => {
  beforeEach(async () => {
    await core().delete(notifications);
  });

  it("tells the author of a kit it holds, in the hide notice's words", async () => {
    const entryId = await sharedEntry();
    await file(entryLink(entryId));
    expect(await hideNoticesFor(await authorOf(entryId))).toStrictEqual([
      {
        kind: "content_hidden",
        subjectId: entryId,
        body: HIDDEN_NOTICE.entry,
        read: false,
      },
    ]);
  });

  it("tells the author of a photo it holds, screened or not", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const photos = [
      await photoOn(entryId, "pass"),
      await photoOn(entryId, "pending"),
    ];
    for (const photoId of photos) await file(photoLink(entryId, photoId));
    const notices = await hideNoticesFor(author);
    expect(
      notices.map((notice) => notice.subjectId ?? "").toSorted(byId),
    ).toStrictEqual(photos.toSorted(byId));
    for (const notice of notices) {
      expect(notice).toMatchObject({
        kind: "content_hidden",
        body: HIDDEN_NOTICE.photo,
      });
    }
  });

  it("tells nobody of a removed kit or a flagged photo, which it does not move", async () => {
    const entryId = await sharedEntry();
    await core()
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, entryId));
    const photoId = await photoOn(entryId, "flagged");
    await file(entryLink(entryId));
    await file(photoLink(entryId, photoId));
    expect(await hideNoticesFor(await authorOf(entryId))).toStrictEqual([]);
  });

  it("does not tell them again when a second request finds it already hidden", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    await file(entryLink(entryId));
    await core()
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.userId, author));
    await file(`${entryLink(entryId)}/`);
    expect(await hideNoticesFor(author)).toMatchObject([{ read: true }]);
  });

  it("tells nobody for a link that is not ours", async () => {
    await sharedEntry();
    await file("https://elsewhere.example/img");
    expect(await core().select().from(notifications)).toStrictEqual([]);
  });
});

/**
The "left it up" notices a runner holds: what each is about, its words, and whether read.
*/
async function keptNoticesTo(userId: string) {
  return core()
    .select({
      subjectId: notifications.subjectId,
      body: notifications.body,
      read: notifications.read,
    })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.kind, "content_kept"),
      ),
    );
}

describe("the author's notice of a Decline (R-163)", () => {
  beforeEach(async () => {
    await core().delete(notifications);
  });

  it("tells the author of a kit it gives back that it was left up", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const id = await file(entryLink(entryId));

    expect(await decline(id)).toBe("decided");

    expect(await entryStatus(entryId)).toBe("ok");
    expect(await keptNoticesTo(author)).toStrictEqual([
      { subjectId: entryId, body: KEPT_NOTICE.entry, read: false },
    ]);
  });

  it("tells the author of a photo it gives back, in the photo's words", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const photoId = await photoOn(entryId, "pass");
    const id = await file(photoLink(entryId, photoId));

    await decline(id);

    expect(await photoStatus(photoId)).toBe("pending");
    expect(await keptNoticesTo(author)).toStrictEqual([
      { subjectId: photoId, body: KEPT_NOTICE.photo, read: false },
    ]);
  });

  it("does not tell them again when the Decline is pressed again", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const id = await file(entryLink(entryId));
    await decline(id);
    await core()
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.userId, author));

    await decline(id);

    expect(await keptNoticesTo(author)).toStrictEqual([
      { subjectId: entryId, body: KEPT_NOTICE.entry, read: true },
    ]);
  });

  it("tells nobody of a kit the request never hid", async () => {
    // Filed straight into the table, so it held nothing: the kit stayed
    // public, and there is nothing to give back or to tell.
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });

    expect(await decline(id)).toBe("decided");

    expect(await entryStatus(entryId)).toBe("ok");
    expect(await keptNoticesTo(author)).toStrictEqual([]);
  });

  it("tells nobody while a review row still holds the kit", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const id = await file(entryLink(entryId));
    await openRow("entry", entryId, "reports");

    await decline(id);

    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await keptNoticesTo(author)).toStrictEqual([]);
  });

  it("tells the author when Block and decline all gives it back", async () => {
    const entryId = await sharedEntry();
    const author = await authorOf(entryId);
    const id = await file(entryLink(entryId));
    const shown = await shownBlockOf(id);

    expect(
      await blockAndDeclineAll(core(), "op-one", { requestId: id, shown }, NOW),
    ).toMatchObject({ status: "blocked" });

    expect(await entryStatus(entryId)).toBe("ok");
    expect(await keptNoticesTo(author)).toStrictEqual([
      { subjectId: entryId, body: KEPT_NOTICE.entry, read: false },
    ]);
  });
});

/**
 * `db`, with `before` run once just ahead of its first batch: the other
 * operator's decision landing between this one's read and its writes.
 */
function landingFirst(before: () => Promise<unknown>): ReturnType<typeof core> {
  const db = core();
  let isFirst = true;
  return new Proxy(db, {
    get(target, key, receiver) {
      if (key !== "batch") {
        const value: unknown = Reflect.get(target, key, receiver);
        return value;
      }
      return async (...items: Parameters<typeof db.batch>) => {
        if (isFirst) {
          isFirst = false;
          await before();
        }
        return target.batch(...items);
      };
    },
  });
}

describe("two opposite decisions sent together", () => {
  it("takes nothing down when a Decline lands first, and says it was already decided", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    const declineFirst = landingFirst(async () =>
      decideRemovalRequest(
        core(),
        "op-two",
        id,
        {
          shown: await shownRequestOf(id),
          outcome: "declined",
          reason: "Not you",
        },
        NOW + 5,
      ),
    );

    expect(
      await decideRemovalRequest(
        declineFirst,
        "op-one",
        id,
        { shown: await shownRequestOf(id), outcome: "removed" },
        NOW + 10,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      resolvedBy: "op-two",
    });
    expect(await entryStatus(entryId)).toBeDefined();
    const actions = await core()
      .select()
      .from(moderationActions)
      .where(eq(moderationActions.subjectId, entryId));
    expect(actions).toStrictEqual([]);
    const emails = await emailsToSam();
    expect(emails.map((email) => email.email.template)).toMatchObject([
      { kind: "removal_request_decided", outcome: "declined" },
    ]);
  });

  it("declines nothing when a Take it down lands first, and says it was already decided", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    const takedownFirst = landingFirst(async () =>
      decideRemovalRequest(
        core(),
        "op-two",
        id,
        { shown: await shownRequestOf(id), outcome: "removed" },
        NOW + 5,
      ),
    );

    expect(
      await decideRemovalRequest(
        takedownFirst,
        "op-one",
        id,
        {
          shown: await shownRequestOf(id),
          outcome: "declined",
          reason: "Not you",
        },
        NOW + 10,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedBy: "op-two",
    });
    expect(await entryStatus(entryId)).toBeUndefined();
    const emails = await emailsToSam();
    expect(emails.map((email) => email.email.template)).toMatchObject([
      { kind: "removal_request_decided", outcome: "removed" },
    ]);
  });

  it("declines nothing when a Take it down's takedown landed and its claim has not yet", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    // The other operator's takedown batch, as Take it down sends it, with
    // the request still pending: its claim's batch comes after.
    await moderateContent(core(), {
      actorId: "op-two",
      action: "takedown",
      subjectType: "entry",
      subjectId: entryId,
      reason: "intimate",
      notice: removalRequestNotice(id),
    });

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        {
          shown: await shownRequestOf(id),
          outcome: "declined",
          reason: "Not you",
        },
        NOW + 10,
      ),
    ).toBe("already_decided");
    const row = await requestRow(id);
    expect(row?.status).toBe("pending");
    expect(await emailsToSam()).toStrictEqual([]);
  });

  it.each([
    { named: "a kit of ours", isOurs: true },
    { named: "a link that is not ours", isOurs: false },
  ])(
    "answers already decided to a Take it down of $named that the lapse declined first, and takes nothing down",
    async ({ isOurs }) => {
      const entryId = await sharedEntry();
      const id = await seedRequest(
        isOurs ? { subjectType: "entry", subjectId: entryId } : undefined,
      );
      await core()
        .update(takedownRequests)
        .set({ holdState: "confirm" })
        .where(eq(takedownRequests.id, id));
      const pastDue = NOW + 172_800 + 1;
      const lapseFirst = landingFirst(async () =>
        declineLapsedRequests(core(), pastDue),
      );

      expect(
        await decideRemovalRequest(
          lapseFirst,
          "op-one",
          id,
          { shown: await shownRequestOf(id), outcome: "removed" },
          pastDue,
        ),
      ).toBe("already_decided");
      const row = await requestRow(id);
      expect(row).toMatchObject({
        status: "declined",
        declineReason: "Not confirmed",
      });
      expect(row?.resolvedBy).toBeNull();
      expect(await entryStatus(entryId)).toBeDefined();
      expect(await emailsToSam()).toStrictEqual([]);
    },
  );

  it.each([
    "boom",
    "NOT NULL constraint failed: review_queue.status",
    "takedown_requests.status could not be read",
  ])(
    "passes on a takedown's failure that is not the request's hold: %s",
    async (message) => {
      const entryId = await sharedEntry();
      const id = await seedRequest({
        subjectType: "entry",
        subjectId: entryId,
      });
      const failing = landingFirst(() => Promise.reject(new Error(message)));

      await expect(
        decideRemovalRequest(
          failing,
          "op-one",
          id,
          { shown: await shownRequestOf(id), outcome: "removed" },
          NOW + 10,
        ),
      ).rejects.toThrow(new Error(message));
      const row = await requestRow(id);
      expect(row?.status).toBe("pending");
    },
  );

  it("answers decided only to the decision whose claim landed", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    const declineFirst = landingFirst(async () =>
      decideRemovalRequest(
        core(),
        "op-two",
        id,
        {
          shown: await shownRequestOf(id),
          outcome: "declined",
          reason: "Not you",
        },
        NOW + 5,
      ),
    );
    expect(
      await decideRemovalRequest(
        declineFirst,
        "op-one",
        id,
        {
          shown: await shownRequestOf(id),
          outcome: "declined",
          reason: "Also not",
        },
        NOW + 10,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      declineReason: "Not you",
      resolvedBy: "op-two",
    });
  });
});

/**
 * Moves a request on after the page read it, as a confirm, a block or the
 * valve would.
 */
async function moveRequest(
  id: string,
  to: Partial<{
    holdState: "held" | "confirm" | "valve" | "blocked";
    confirmedAt: number;
  }>,
): Promise<void> {
  await core()
    .update(takedownRequests)
    .set(to)
    .where(eq(takedownRequests.id, id));
}

/**
 * That a decision was refused as changed since the page loaded, and the
 * request left pending, undecided, with nothing sent.
 */
async function expectRefusedAndPending(
  decided: Promise<unknown>,
  id: string,
): Promise<void> {
  await expect(decided).rejects.toBeInstanceOf(ControlRefusal);
  await expect(decided).rejects.toHaveProperty(
    "message",
    "This changed since the page loaded.",
  );
  expect(await requestRow(id)).toMatchObject({
    status: "pending",
    resolvedAt: NOT_SET,
    resolvedBy: NOT_SET,
    declineReason: NOT_SET,
  });
  expect(await emailsToSam()).toStrictEqual([]);
}

async function takedownsOf(entryId: string) {
  return core()
    .select()
    .from(moderationActions)
    .where(eq(moderationActions.subjectId, entryId));
}

describe("a decision held to the request the page showed", () => {
  it("takes nothing down from a request confirmed since the page showed it", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    await moveRequest(id, { holdState: "held", confirmedAt: NOW });

    await expectRefusedAndPending(
      decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed" },
        NOW,
      ),
      id,
    );
    expect(await entryStatus(entryId)).toBe("ok");
    expect(await takedownsOf(entryId)).toStrictEqual([]);
  });

  it("declines nothing on a request confirmed since the page showed it", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    await moveRequest(id, { holdState: "held", confirmedAt: NOW });

    await expectRefusedAndPending(
      decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "declined", reason: "Not you" },
        NOW,
      ),
      id,
    );
  });

  it("marks nothing removed on a link not ours confirmed since the page showed it", async () => {
    const id = await seedRequest(undefined);
    const shown = await shownRequestOf(id);
    await moveRequest(id, { confirmedAt: NOW });

    await expectRefusedAndPending(
      decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed" },
        NOW,
      ),
      id,
    );
  });

  it("takes nothing down from a confirmed request whose hold moved since, and takes it down as the page reads it now", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "valve", confirmedAt: NOW });
    const shown = await shownRequestOf(id);
    expect(shown).toStrictEqual({ holdState: "valve", isConfirmed: true });
    await moveRequest(id, { holdState: "held" });

    await expectRefusedAndPending(
      decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed" },
        NOW,
      ),
      id,
    );
    expect(await takedownsOf(entryId)).toStrictEqual([]);

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown: await shownRequestOf(id), outcome: "removed" },
        NOW + 60,
      ),
    ).toBe("decided");
    expect(await entryStatus(entryId)).toBeUndefined();
  });

  it("answers a request decided since as already decided, though its hold moved too", async () => {
    const id = await seedRequest(undefined);
    const shown = await shownRequestOf(id);
    await decideRemovalRequest(
      core(),
      "op-one",
      id,
      { shown, outcome: "removed" },
      NOW,
    );
    await moveRequest(id, { confirmedAt: NOW });

    expect(
      await decideRemovalRequest(
        core(),
        "op-two",
        id,
        { shown, outcome: "declined", reason: "no" },
        NOW + 60,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedBy: "op-one",
    });
  });

  it("says not found for a request gone before its decision landed, and sends nothing", async () => {
    const id = await seedRequest(undefined);
    const goneFirst = landingFirst(() =>
      core().delete(takedownRequests).where(eq(takedownRequests.id, id)),
    );

    expect(
      await decideRemovalRequest(
        goneFirst,
        "op-one",
        id,
        { shown: await shownRequestOf(id), outcome: "declined", reason: "no" },
        NOW,
      ),
    ).toBe("not_found");
    expect(await emailsToSam()).toStrictEqual([]);
  });
});

/**
`db`, counting the batches sent through it.
*/
function countingBatches() {
  const db = core();
  let batches = 0;
  const counted = new Proxy(db, {
    get(target, key, receiver) {
      if (key !== "batch") {
        const value: unknown = Reflect.get(target, key, receiver);
        return value;
      }
      return (...items: Parameters<typeof db.batch>) => {
        batches += 1;
        return target.batch(...items);
      };
    },
  });
  return { db: counted, batches: () => batches };
}

/**
 * A handle on the core database whose second batch first lets `before`
 * land: the moment between a removal's takedown and its decision.
 */
function landingSecond(
  before: () => Promise<unknown>,
): ReturnType<typeof core> {
  const db = core();
  let batches = 0;
  return new Proxy(db, {
    get(target, key, receiver) {
      if (key !== "batch") {
        const value: unknown = Reflect.get(target, key, receiver);
        return value;
      }
      return async (...items: Parameters<typeof db.batch>) => {
        batches += 1;
        if (batches === 2) await before();
        return target.batch(...items);
      };
    },
  });
}

describe("a removal's own takedown", () => {
  it("decides the request and tells the requester when it was confirmed between the takedown and the decision", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    const confirmedBetween = landingSecond(() =>
      moveRequest(id, { holdState: "held", confirmedAt: NOW }),
    );

    expect(
      await decideRemovalRequest(
        confirmedBetween,
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        NOW,
      ),
    ).toBe("decided");
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedBy: "op-one",
      confirmedAt: NOW,
    });
    expect(await entryStatus(entryId)).toBeUndefined();
    expect(await emailsToSam()).toHaveLength(1);
  });

  it("decides the request on a repeat of the press whose takedown landed, though it was confirmed since", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    const idempotencyKey = newUlid();
    await moderateContent(core(), {
      actorId: "op-one",
      action: "takedown",
      subjectType: "entry",
      subjectId: entryId,
      reason: "intimate",
      notice: removalRequestNotice(id),
      actionId: idempotencyKey,
    });
    await moveRequest(id, { holdState: "held", confirmedAt: NOW });

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey },
        NOW,
      ),
    ).toBe("decided");
    expect(await emailsToSam()).toHaveLength(1);
  });

  it("answers a repeat of the press decided once its first attempt's claim landed, in an earlier second", async () => {
    const { entryId, id, shown } = await unconfirmed();
    const press = {
      shown,
      outcome: "removed",
      idempotencyKey: newUlid(),
    } as const;
    expect(await decideRemovalRequest(core(), "op-one", id, press, NOW)).toBe(
      "decided",
    );

    expect(
      await decideRemovalRequest(core(), "op-one", id, press, NOW + 5),
    ).toBe("decided");
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      resolvedAt: NOW,
      resolvedBy: "op-one",
    });
    expect(await entryStatus(entryId)).toBeUndefined();
    expect(await emailsToSam()).toHaveLength(1);
  });

  it("answers a second Decline by the same operator, from a page read before the first, as already decided", async () => {
    const { id, shown } = await unconfirmed();
    const press = { shown, outcome: "declined", reason: "Not you" } as const;
    expect(await decideRemovalRequest(core(), "op-one", id, press, NOW)).toBe(
      "decided",
    );

    expect(
      await decideRemovalRequest(core(), "op-one", id, press, NOW + 5),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      resolvedAt: NOW,
    });
  });

  it("writes nothing after a takedown the page's request refused", async () => {
    const { entryId, id, shown } = await unconfirmed();
    await moveRequest(id, { holdState: "held", confirmedAt: NOW });
    const counted = countingBatches();

    await expectRefusedAndPending(
      decideRemovalRequest(
        counted.db,
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        NOW,
      ),
      id,
    );
    expect(counted.batches()).toBe(1);
    expect(await entryStatus(entryId)).toBe("ok");
  });

  it("holds a press to what the page showed when another press took the subject down", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    await moderateContent(core(), {
      actorId: "op-two",
      action: "takedown",
      subjectType: "entry",
      subjectId: entryId,
      reason: "intimate",
      notice: removalRequestNotice(id),
      actionId: newUlid(),
    });
    await moveRequest(id, { holdState: "held", confirmedAt: NOW });

    await expectRefusedAndPending(
      decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        NOW,
      ),
      id,
    );
  });
});

/**
A request waiting on its confirm, and the page that showed it.
*/
async function unconfirmed() {
  const entryId = await sharedEntry();
  const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
  await moveRequest(id, { holdState: "confirm" });
  return { entryId, id, shown: await shownRequestOf(id) };
}

/**
The first attempt's takedown, landed under its key, and the attempt ended.
*/
async function takenDownBy(
  actorId: string,
  entryId: string,
  id: string,
  idempotencyKey = newUlid(),
) {
  await moderateContent(core(), {
    actorId,
    action: "takedown",
    subjectType: "entry",
    subjectId: entryId,
    reason: "intimate",
    notice: removalRequestNotice(id),
    actionId: idempotencyKey,
  });
}

describe("a removal's own takedown, then the lapse sweep", () => {
  const pastDue = NOW + 172_801;

  /**
  The request as a removal by op-one leaves it, with its email owed once.
  */
  async function expectRemovedAndTold(id: string, entryId: string) {
    expect(await requestRow(id)).toMatchObject({
      status: "removed",
      declineReason: NOT_SET,
      resolvedAt: pastDue,
      resolvedBy: "op-one",
    });
    expect(await entryStatus(entryId)).toBeUndefined();
    expect(await emailsToSam()).toHaveLength(1);
  }

  /**
   * The request as a sweep from the deploy before this one left it, which
   * declined a request whose takedown had landed: lapsed, by nobody.
   */
  async function lapsedByAnEarlierSweep(id: string) {
    await core()
      .update(takedownRequests)
      .set({
        status: "declined",
        declineReason: "Not confirmed",
        resolvedAt: pastDue,
      })
      .where(eq(takedownRequests.id, id));
  }

  it("keeps a request whose takedown landed pending through the sweep, and a fresh press decides it and tells the requester", async () => {
    const { entryId, id, shown } = await unconfirmed();
    await takenDownBy("op-one", entryId, id);

    await declineLapsedRequests(core(), pastDue);

    expect(await requestRow(id)).toMatchObject({ status: "pending" });
    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        pastDue,
      ),
    ).toBe("decided");
    await expectRemovedAndTold(id, entryId);
  });

  it("decides the request and tells the requester when an earlier sweep declined it between the takedown and the decision", async () => {
    const { entryId, id, shown } = await unconfirmed();
    const lapsedBetween = landingSecond(() => lapsedByAnEarlierSweep(id));

    expect(
      await decideRemovalRequest(
        lapsedBetween,
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        pastDue,
      ),
    ).toBe("decided");
    await expectRemovedAndTold(id, entryId);
  });

  it("decides the request on a repeat of the press whose takedown landed before an earlier sweep declined it", async () => {
    const { entryId, id, shown } = await unconfirmed();
    const idempotencyKey = newUlid();
    await takenDownBy("op-one", entryId, id, idempotencyKey);
    await lapsedByAnEarlierSweep(id);

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey },
        pastDue,
      ),
    ).toBe("decided");
    await expectRemovedAndTold(id, entryId);
  });

  it("leaves a request an earlier sweep declined alone when another press took the subject down", async () => {
    const { entryId, id, shown } = await unconfirmed();
    await takenDownBy("op-two", entryId, id);
    await lapsedByAnEarlierSweep(id);

    expect(
      await decideRemovalRequest(
        core(),
        "op-one",
        id,
        { shown, outcome: "removed", idempotencyKey: newUlid() },
        pastDue,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      resolvedBy: NOT_SET,
    });
    expect(await emailsToSam()).toStrictEqual([]);
  });
});

describe("a Decline the lapse got to first, in the same second", () => {
  it("owes the requester nothing of the operator's reason", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    await moveRequest(id, { holdState: "confirm" });
    const shown = await shownRequestOf(id);
    const pastDue = NOW + 172_801;
    const lapsedFirst = landingFirst(() =>
      declineLapsedRequests(core(), pastDue),
    );

    expect(
      await decideRemovalRequest(
        lapsedFirst,
        "op-one",
        id,
        { shown, outcome: "declined", reason: "Not you" },
        pastDue,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      resolvedAt: pastDue,
      resolvedBy: NOT_SET,
    });
    expect(await emailsToSam()).toStrictEqual([]);
  });
});

describe("a Decline a Block by the same operator got to first, in the same second", () => {
  it("owes the requester nothing, and says it was already decided", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    const shown = await shownRequestOf(id);
    const blockShown = await shownBlockOf(id);
    const now = nowSeconds();
    const blockedFirst = landingFirst(() =>
      blockAndDeclineAll(
        core(),
        "op-one",
        { requestId: id, shown: blockShown },
        now,
      ),
    );

    expect(
      await decideRemovalRequest(
        blockedFirst,
        "op-one",
        id,
        { shown, outcome: "declined", reason: "Not you" },
        now,
      ),
    ).toBe("already_decided");
    expect(await requestRow(id)).toMatchObject({
      status: "declined",
      declineReason: "Blocked as abuse",
      resolvedBy: "op-one",
    });
    expect(await emailsToSam()).toStrictEqual([]);
  });
});

/**
 * What SQLite plans for a statement Block sent, its parameters bound as
 * nulls: an equality on a null plans as one on any value.
 */
async function planOf(statement: string): Promise<string[]> {
  const nulls = Array.from(statement.matchAll(/\?/gu), () => NOT_SET);
  const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${statement}`)
    .bind(...nulls)
    .all<{ detail: string }>();
  return plan.results.map((row) => row.detail);
}

describe("Block's reads of a requester's set (owner, 2026-12-12)", () => {
  it("counts the open set twice and looks for what moved since the page, each a search of its own copy of the table by a key's index", async () => {
    const entryId = await sharedEntry();
    const id = await seedRequest({ subjectType: "entry", subjectId: entryId });
    const shown = await shownBlockOf(id);

    const { prepared } = await queriesDuring(() =>
      blockAndDeclineAll(core(), "op-one", { requestId: id, shown }, NOW),
    );
    const plans = await Promise.all(
      prepared.map((statement) => planOf(statement)),
    );

    // The set's reads name their own copy of `takedown_requests`, so the
    // press's own row and its requester's set are never read as one.
    // These are SQLite's plans: an upgrade of SQLite or D1 can move one
    // without the code being wrong. Then read the new plan, and if each
    // read is still a search of its own copy by a key's index, record it
    // here. Do not delete the test: it holds the names and the searches.
    expect(
      plans.flat().filter((row) => row.startsWith("SEARCH requester_")),
    ).toStrictEqual([
      "SEARCH requester_open USING INDEX takedown_requests_ip_status (ip_key=? AND status=?)",
      "SEARCH requester_open USING INDEX takedown_requests_ip_status (ip_key=? AND status=?)",
      "SEARCH requester_moved USING INDEX takedown_requests_ip_status (ip_key=?)",
    ]);
  });
});
