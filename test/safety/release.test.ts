import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import {
  entryPhotos,
  outfitEntries,
  reports,
  reviewQueue,
  userProfiles,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  claimForReview,
  releaseReview,
} from "../../src/modules/safety/review/review";
import {
  burstsToRelease,
  RELEASE_BATCH,
  RELEASE_WINDOW_S,
  releaseHolds,
  waitingHoldsSince,
} from "../../src/modules/safety/review/release";

import {
  makeEntry,
  makeRun,
  makeUser,
  opened,
  resetSafetyTables,
} from "./helpers";

/**
 * Design 164: releasing a burst of one cause's holds, Approve for each,
 * from a time on.
 */

const core = () => drizzle(env.DIALED_CORE);

/**
An hour ago: inside the day a release may reach back (SA-L12).
*/
const SINCE = nowSeconds() - 60 * 60;

beforeEach(resetSafetyTables);

/**
 * A photo held by `source` (a fingerprint match unless named), queued at
 * `openedAt`: what a release puts back.
 */
async function heldPhoto(
  openedAt: number,
  source: "fingerprint" | "classifier" = "fingerprint",
): Promise<string> {
  const userId = await makeUser();
  const entryId = await makeEntry({
    userId,
    runId: await makeRun({ userId }),
  });
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId,
      photoKey: `entries/${photoId}`,
      position: 0,
      screenStatus: "hidden_pending_review",
    });
  await core().insert(reviewQueue).values({
    id: newUlid(),
    subjectType: "photo",
    subjectId: photoId,
    source,
    status: "pending",
    createdAt: openedAt,
    openedAt,
  });
  return photoId;
}

async function statusesOf(): Promise<string[]> {
  const rows = await core()
    .select({ status: reviewQueue.status })
    .from(reviewQueue);
  return rows.map((row) => row.status).toSorted((a, b) => a.localeCompare(b));
}

describe("releaseHolds", () => {
  it("approves each waiting hold of the cause since the time, as the operator", async () => {
    const photoId = await heldPhoto(SINCE);
    const reviewer = await makeUser();

    const outcome = await releaseHolds("fingerprint", SINCE, reviewer);

    expect(outcome).toStrictEqual({ released: 1, hasMore: false });
    const [row] = await core()
      .select({
        status: reviewQueue.status,
        resolvedBy: reviewQueue.resolvedBy,
      })
      .from(reviewQueue);
    expect(row).toStrictEqual({ status: "approved", resolvedBy: reviewer });
    // Where an Approve puts a held photo: back to be screened.
    const [photo] = await core()
      .select({ screenStatus: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId));
    expect(photo?.screenStatus).toBe("pending");
  });

  it("sends a photo the classifier held back to be screened, publishing nothing", async () => {
    const photoId = await heldPhoto(SINCE, "classifier");

    const outcome = await releaseHolds("classifier", SINCE, await makeUser());

    expect(outcome).toStrictEqual({ released: 1, hasMore: false });
    expect(await statusesOf()).toStrictEqual(["approved"]);
    const [photo] = await core()
      .select({ screenStatus: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId));
    expect(photo?.screenStatus).toBe("pending");
  });

  it("leaves another cause, an earlier hold, and a decided one alone", async () => {
    await opened("classifier", 1, SINCE);
    await opened("fingerprint", 1, SINCE - 1);
    await opened("fingerprint", 1, SINCE);
    await core()
      .update(reviewQueue)
      .set({ status: "removed" })
      .where(eq(reviewQueue.openedAt, SINCE - 1));

    const outcome = await releaseHolds("fingerprint", SINCE, "op");

    expect(outcome).toStrictEqual({ released: 1, hasMore: false });
    expect(await statusesOf()).toStrictEqual([
      "approved",
      "pending",
      "removed",
    ]);
  });

  it("leaves a runner's row for a person, whatever its cause, and counts only the holds", async () => {
    await opened("classifier", 1, SINCE, "profile");
    await opened("reports", 1, SINCE, "profile");
    await opened("classifier", 1, SINCE, "garment");
    await opened("classifier", 1, SINCE, "entry");

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "classifier", waiting: 2 },
    ]);
    const outcome = await releaseHolds("classifier", SINCE, "op");

    expect(outcome).toStrictEqual({ released: 2, hasMore: false });
    const profileRows = await core()
      .select({ status: reviewQueue.status })
      .from(reviewQueue)
      .where(eq(reviewQueue.subjectType, "profile"));
    expect(profileRows).toStrictEqual([
      { status: "pending" },
      { status: "pending" },
    ]);
  });

  it("says nothing more waits at exactly a batch", async () => {
    await opened("fingerprint", RELEASE_BATCH, SINCE);

    const outcome = await releaseHolds("fingerprint", SINCE, "op");

    expect(outcome).toStrictEqual({ released: RELEASE_BATCH, hasMore: false });
  });

  it("leaves a row another tab holds, and does not count it", async () => {
    await opened("fingerprint", 1, SINCE);
    await core().update(reviewQueue).set({ status: "reviewing" });

    const outcome = await releaseHolds("fingerprint", SINCE, "op");

    expect(outcome).toStrictEqual({ released: 0, hasMore: false });
    expect(await statusesOf()).toStrictEqual(["reviewing"]);
  });

  it("releases a bounded batch a call, oldest first, and says more wait", async () => {
    await opened("fingerprint", RELEASE_BATCH, SINCE);
    await opened("fingerprint", 1, SINCE + 1);

    const first = await releaseHolds("fingerprint", SINCE, "op");
    expect(first).toStrictEqual({ released: RELEASE_BATCH, hasMore: true });
    const [newest] = await core()
      .select({ status: reviewQueue.status })
      .from(reviewQueue)
      .where(eq(reviewQueue.openedAt, SINCE + 1));
    expect(newest?.status).toBe("pending");

    const second = await releaseHolds("fingerprint", SINCE, "op");
    expect(second).toStrictEqual({ released: 1, hasMore: false });
  });
});

/**
 * A `reports` row on a kit, and a report of `reason` filed on that kit.
 */
async function reportsRowWith(reason: "intimate" | "spam"): Promise<string> {
  const subjectId = newUlid();
  await core()
    .insert(reports)
    .values({
      id: newUlid(),
      reporterId: await makeUser(),
      subjectType: "entry",
      subjectId,
      reason,
      createdAt: SINCE,
    });
  await core().insert(reviewQueue).values({
    id: newUlid(),
    subjectType: "entry",
    subjectId,
    source: "reports",
    status: "pending",
    createdAt: SINCE,
    openedAt: SINCE,
  });
  return subjectId;
}

describe("what a release may reach (SA-L12)", () => {
  it("reaches back a day at most, whatever time it is asked about", async () => {
    const photoId = await heldPhoto(nowSeconds() - RELEASE_WINDOW_S - 60);
    await heldPhoto(nowSeconds() - RELEASE_WINDOW_S + 60);

    const outcome = await releaseHolds("fingerprint", 0, "op");

    expect(outcome).toStrictEqual({ released: 1, hasMore: false });
    const [photo] = await core()
      .select({ screenStatus: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId));
    expect(photo?.screenStatus).toBe("hidden_pending_review");
  });

  it("leaves a reports row on the removal clock for a person, and does not offer it", async () => {
    await reportsRowWith("intimate");
    await reportsRowWith("spam");

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "reports", waiting: 1 },
    ]);
    const outcome = await releaseHolds("reports", SINCE, "op");

    expect(outcome).toStrictEqual({ released: 1, hasMore: false });
    expect(await statusesOf()).toStrictEqual(["approved", "pending"]);
  });

  it("releases a reports row whose intimate report a person approved before ordinary reports reopened it (#1466)", async () => {
    const subjectId = await reportsRowWith("spam");
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId,
        reason: "intimate",
        createdAt: SINCE - 100,
      });
    await core()
      .update(reviewQueue)
      .set({ approvedAt: SINCE - 50 });

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "reports", waiting: 1 },
    ]);
    expect(await releaseHolds("reports", SINCE, "op")).toStrictEqual({
      released: 1,
      hasMore: false,
    });
  });

  it("approves nothing for a row a report of a reason that hides at once reached after the release read it", async () => {
    const subjectId = await reportsRowWith("spam");
    const [row] = await core().select({ id: reviewQueue.id }).from(reviewQueue);
    if (row === undefined) throw new Error("nothing queued");
    expect(await claimForReview(row.id, "op", "reports")).toBe("claimed");
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId,
        reason: "intimate",
        createdAt: nowSeconds(),
      });

    expect(await releaseReview(row.id, "op")).toBe("already_resolved");
    expect(await statusesOf()).toStrictEqual(["reviewing"]);
  });

  it("leaves a row whose cause changed after it was read", async () => {
    await opened("classifier", 1, SINCE);

    const [outcome] = await Promise.all([
      releaseHolds("classifier", SINCE, "op"),
      core().update(reviewQueue).set({ source: "reports" }),
    ]);

    expect(outcome).toStrictEqual({ released: 0, hasMore: false });
    expect(await statusesOf()).toStrictEqual(["pending"]);
  });
});

/**
Closes the account of the runner whose kit the photo is on.
*/
async function closeOwnerOf(photoId: string): Promise<void> {
  const [photo] = await core()
    .select({ userId: outfitEntries.userId })
    .from(entryPhotos)
    .innerJoin(outfitEntries, eq(outfitEntries.id, entryPhotos.entryId))
    .where(eq(entryPhotos.id, photoId));
  if (photo === undefined) throw new Error("no photo");
  await core()
    .update(userProfiles)
    .set({ bannedAt: 1 })
    .where(eq(userProfiles.userId, photo.userId));
}

describe("a closed account's holds", () => {
  it("are neither counted nor approved by a release", async () => {
    const closed = await heldPhoto(SINCE);
    const open = await heldPhoto(SINCE);
    await closeOwnerOf(closed);

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "fingerprint", waiting: 1 },
    ]);
    expect(await releaseHolds("fingerprint", SINCE, "op")).toStrictEqual({
      released: 1,
      hasMore: false,
    });
    const rows = await core()
      .select({ subjectId: reviewQueue.subjectId, status: reviewQueue.status })
      .from(reviewQueue);
    expect(rows.find((row) => row.subjectId === closed)?.status).toBe(
      "pending",
    );
    expect(rows.find((row) => row.subjectId === open)?.status).toBe("approved");
  });
});

describe("what Review offers to release", () => {
  it("counts each cause's open holds since the time, and lists no cause with none", async () => {
    await opened("reports", 2, SINCE);
    await opened("fingerprint", 1, SINCE);
    await opened("fingerprint", 1, SINCE - 1);
    await opened("classifier", 1, SINCE);
    await core()
      .update(reviewQueue)
      .set({ status: "approved" })
      .where(eq(reviewQueue.source, "classifier"));
    // A stuck photo (D-157) is never offered: Approve would publish it.
    await opened("unscreened", 3, SINCE);
    await opened("missing_file", 1, SINCE);

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "fingerprint", waiting: 1 },
      { cause: "reports", waiting: 2 },
    ]);
  });

  it("counts a hold a tab has claimed and not decided as waiting", async () => {
    await opened("fingerprint", 1, SINCE);
    await core().update(reviewQueue).set({ status: "reviewing" });

    expect(await waitingHoldsSince(SINCE)).toStrictEqual([
      { cause: "fingerprint", waiting: 1 },
    ]);
  });

  it("reads the last day, and says where it starts", async () => {
    const before = nowSeconds();
    await opened("fingerprint", 1, before - 60);
    await opened("fingerprint", 1, before - RELEASE_WINDOW_S - 60);

    const { bursts, burstsSince } = await burstsToRelease();

    expect(bursts).toStrictEqual([{ cause: "fingerprint", waiting: 1 }]);
    expect(burstsSince).toBeGreaterThanOrEqual(before - RELEASE_WINDOW_S);
    expect(burstsSince).toBeLessThanOrEqual(
      nowSeconds() - RELEASE_WINDOW_S + 5,
    );
  });
});
