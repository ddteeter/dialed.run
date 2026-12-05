import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import {
  entryPhotos,
  reports,
  reviewQueue,
  takedownRequests,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { STORED_REPORT_REASONS } from "../../src/lib/contracts/report-reasons";
import { newUlid } from "../../src/lib/ids";
import { pendingReviewQueue } from "../../src/modules/safety/review/review";
import {
  pendingTakedownCount,
  pendingTakedownPage,
} from "../../src/modules/safety/takedowns/takedown-requests";
import {
  aloneThenBeside,
  expectUnmoved,
  insertInChunks,
  resetForTableSize,
  seedOtherRunners,
} from "../feed/table-size";
import {
  makeEntry,
  makeRun,
  makeVerifiedUser,
  NOW,
  resetSafetyTables,
} from "./helpers";

/**
 * Design 334 part 2 (#565): the Desk's Review page beside a thousand other
 * runners' kits, each reported, its Review row decided, and a removal
 * request about it declined — the history every busy Desk keeps. Each
 * test names the indexes it rides on; each was checked once with them
 * dropped, and failed.
 *
 * The Desk's runner list (`deskRunnersQuery`) is not here: every one of its
 * reads scans `user` today (#565's report).
 */

function core() {
  return drizzle(env.DIALED_CORE);
}

beforeEach(async () => {
  await resetSafetyTables();
  await resetForTableSize();
  await core().delete(takedownRequests);
});

/**
A shared kit of a fresh runner's, with one photo.
*/
async function kit(): Promise<{ entryId: string; photoId: string }> {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience: "runners" });
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId,
      photoKey: `entries/${userId}/${entryId}/${photoId}`,
      position: 0,
      screenStatus: "pass",
    });
  return { entryId, photoId };
}

const [REASON] = STORED_REPORT_REASONS;

/**
 * What Review is waiting on: a kit two runners reported, a photo the
 * classifier raised, and two removal requests naming kits of ours.
 */
async function waitingOnReview(): Promise<void> {
  const reported = await kit();
  for (let index = 0; index < 2; index += 1) {
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeVerifiedUser(),
        subjectType: "entry",
        subjectId: reported.entryId,
        reason: REASON,
        createdAt: NOW,
      });
  }
  await core().insert(reviewQueue).values({
    id: newUlid(),
    subjectType: "entry",
    subjectId: reported.entryId,
    source: "reports",
    status: "pending",
    createdAt: NOW,
  });
  const flagged = await kit();
  await core().insert(reviewQueue).values({
    id: newUlid(),
    subjectType: "photo",
    subjectId: flagged.photoId,
    source: "classifier",
    status: "pending",
    createdAt: NOW,
  });
  for (let index = 0; index < 2; index += 1) {
    const named = await kit();
    await core()
      .insert(takedownRequests)
      .values(removalRequest(named.entryId, "pending"));
  }
}

/**
A removal request whose link names `entryId`, in `status`.
*/
function removalRequest(
  entryId: string,
  status: "pending" | "declined",
): typeof takedownRequests.$inferInsert {
  return {
    id: newUlid(),
    requesterEmail: `${newUlid().toLowerCase()}@example.test`,
    signature: "Sam Runner",
    location: `https://dialed.run/feed/entry/${entryId}`,
    subjectType: "entry",
    subjectId: entryId,
    status,
    dueAt: NOW + 48 * 3600,
    createdAt: NOW,
    resolvedAt: status === "pending" ? undefined : NOW,
    resolvedBy: status === "pending" ? undefined : "the-admin",
    idempotencyKey: newUlid(),
  };
}

/**
 * `count` other runners (`seedOtherRunners`), each kit reported by the
 * next runner, its Review row approved, and a removal request about it
 * declined: rows in every table Review reads, none of them waiting.
 */
async function decidedHistory(count: number): Promise<void> {
  const { userIds, entryIds } = await seedOtherRunners(count);
  await insertInChunks(
    reports,
    entryIds.map((entryId, index) => ({
      id: newUlid(),
      reporterId: userIds[(index + 1) % count] ?? "",
      subjectType: "entry" as const,
      subjectId: entryId,
      reason: REASON,
      createdAt: NOW,
    })),
  );
  await insertInChunks(
    reviewQueue,
    entryIds.map((entryId) => ({
      id: newUlid(),
      subjectType: "entry" as const,
      subjectId: entryId,
      source: "reports" as const,
      status: "approved" as const,
      resolvedBy: "the-admin",
      resolvedAt: NOW,
      approvedAt: NOW,
      createdAt: NOW,
    })),
  );
  await insertInChunks(
    takedownRequests,
    entryIds.map((entryId) => removalRequest(entryId, "declined")),
  );
}

describe("the Desk's Review page beside a thousand decided cases", () => {
  // With `review_queue_status_created` alone dropped the planner seeks the
  // status on `review_queue_claimed` and still passes; with both dropped
  // it scans, and fails.
  it("pendingReviewQueue reads the same rows (review_queue_status_created, reports_subject)", async () => {
    await waitingOnReview();

    // `readAt` is the clock when the page was read, which moves between
    // the three reads; every other field must not.
    const measured = await aloneThenBeside(async () => {
      const rows = await pendingReviewQueue();
      return rows.map((row) => ({ ...row, readAt: 0 }));
    }, decidedHistory);

    expect(measured.alone.result).toHaveLength(2);
    expect(measured.alone.result).toContainEqual(
      expect.objectContaining({ reporterCount: 2 }),
    );
    expectUnmoved(measured);
  });

  it("pendingTakedownPage and pendingTakedownCount read the same rows (takedown_requests_status_due)", async () => {
    await waitingOnReview();

    const measured = await aloneThenBeside(async () => {
      const page = await pendingTakedownPage(core(), { now: NOW });
      return { page, pending: await pendingTakedownCount(core()) };
    }, decidedHistory);

    expect(measured.alone.result.page.requests).toHaveLength(2);
    expect(measured.alone.result.pending).toBe(2);
    expectUnmoved(measured);
  });
});
