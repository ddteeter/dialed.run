import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { z } from "zod";

import {
  entryPhotos,
  notifications,
  outfitEntries,
  products,
  reports,
  reviewQueue,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { orSqlNull } from "../../src/lib/sql/sql-null";
import {
  pendingReviewCount,
  resolveReview,
  reviewResolution,
} from "../../src/modules/safety/review";
import { moderationThresholds } from "../../src/modules/safety/screening";
import {
  claimForReview,
  openRow,
  openSubject,
  pendingReviewQueue,
  reasonsFrom,
  type ReviewSubjectType,
} from "../../src/modules/safety/review/review";
import { fileReport } from "../../src/modules/safety/reports/reports";
import { pendingEntryPhotos } from "../../src/modules/safety/screening/screening";
import { reportersToHide } from "../../src/modules/safety/screening/thresholds";

/**
 * How many distinct reporters hide a subject for a reason off the clock,
 * from the test config's invented thresholds (design 183), never a
 * hand-written number that would pin production's.
 */
function autoHideReporterThreshold(): number {
  // Read when a test runs, not while the file is collected (#1844).
  return reportersToHide("spam", moderationThresholds());
}

import { noPurge } from "../purge-spy";
import {
  makeEntry,
  makeProduct,
  makeRun,
  makeUser,
  makeVerifiedUser,
  resetSafetyTables,
} from "./helpers";
import { nowSeconds } from "../../src/lib/now";
import { oweInCore } from "../queue-fakes";

function core() {
  return drizzle(env.DIALED_CORE);
}

/**
 * Reports an entry up to the threshold and returns it with its queue row —
 * the state every test below starts from.
 */
async function queuedEntry(): Promise<{ entryId: string; queueId: string }> {
  const author = await makeUser();
  const runId = await makeRun({ userId: author });
  const entryId = await makeEntry({
    userId: author,
    runId,
    audience: "runners",
  });

  for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
    const reporter = await makeUser();
    await fileReport(
      {
        reporterId: reporter,
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
      },
      oweInCore,
      noPurge,
    );
  }

  const [queued] = await pendingReviewQueue();
  if (!queued) throw new Error("nothing queued");
  return { entryId, queueId: queued.id };
}

/**
 * An entry photo three distinct people have reported — the state all
 * three photo tests below start from.
 */
async function reportedPhoto(): Promise<string> {
  const author = await makeUser();
  const runId = await makeRun({ userId: author });
  const entryId = await makeEntry({
    userId: author,
    runId,
    audience: "runners",
  });
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId,
      photoKey: `entries/${author}/${entryId}/${photoId}`,
      position: 0,
    });
  for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      oweInCore,
      noPurge,
    );
  }
  return photoId;
}

async function photoStatusOf(photoId: string): Promise<string> {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId))
    .limit(1);
  if (!row) throw new Error("photo vanished");
  return row.status;
}

/**
 * A queue row with no reports behind it, the way the screening path
 * raises one.
 */
async function enqueueClassifierRow(): Promise<void> {
  await core().insert(reviewQueue).values({
    id: newUlid(),
    subjectType: "photo",
    subjectId: newUlid(),
    source: "classifier",
    status: "pending",
    createdAt: nowSeconds(),
  });
}

async function statusOf(entryId: string): Promise<string> {
  const [row] = await core()
    .select({ status: outfitEntries.moderationStatus })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId))
    .limit(1);
  if (!row) throw new Error("entry vanished");
  return row.status;
}

describe("claiming a decision (law 2)", () => {
  beforeEach(resetSafetyTables);

  it("lets the first claim through and refuses the second", async () => {
    const { queueId } = await queuedEntry();
    const reviewer = await makeUser();
    const other = await makeUser();

    expect(await claimForReview(queueId, reviewer, "reports")).toBe("claimed");
    // The duplicated tab. Without the status predicate in the UPDATE both
    // claims would "succeed" and the second reviewer would act on a row
    // the first is already deciding.
    expect(await claimForReview(queueId, other, "reports")).toBe(
      "already_taken",
    );
  });
});

describe("resolving a decision", () => {
  beforeEach(resetSafetyTables);

  it("approving puts the entry back in public view", async () => {
    const { entryId, queueId } = await queuedEntry();
    const reviewer = await makeUser();
    expect(await statusOf(entryId)).toBe("hidden_pending_review");

    expect(await resolveReview(queueId, reviewer, "approve")).toBe("resolved");

    expect(await statusOf(entryId)).toBe("ok");
    expect(await pendingReviewCount()).toBe(0);
  });

  it("approving leaves the runner's own sharing choice untouched", async () => {
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    // A shared entry that gets reported, then made private by its author
    // while it waits. If the hide had written the audience (or the boolean
    // kept in step with it until C1), approving would silently publish it.
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }
    await core()
      .update(outfitEntries)
      .set({ audience: "private" })
      .where(eq(outfitEntries.id, entryId));
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    await resolveReview(queued.id, await makeUser(), "approve");

    const [row] = await core()
      .select({ audience: outfitEntries.audience })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId))
      .limit(1);
    expect(row).toEqual({ audience: "private" });
  });

  it("removing marks the entry removed and stamps the reviewer", async () => {
    const { entryId, queueId } = await queuedEntry();
    const reviewer = await makeUser();

    expect(await resolveReview(queueId, reviewer, "remove")).toBe("resolved");

    expect(await statusOf(entryId)).toBe("removed");
    const [row] = await core()
      .select({
        status: reviewQueue.status,
        resolvedBy: reviewQueue.resolvedBy,
        resolvedAt: reviewQueue.resolvedAt,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId))
      .limit(1);
    expect(row?.status).toBe("removed");
    expect(row?.resolvedBy).toBe(reviewer);
    expect(row?.resolvedAt).toBeGreaterThan(0);
  });

  it("refuses to resolve an approved row a second time", async () => {
    // The mirror of the removal case below, and not the same test: the
    // "already resolved" guard names both settled statuses, and a guard
    // that knew only about `removed` would let a second reviewer reverse
    // an approval.
    const { queueId } = await queuedEntry();
    const reviewer = await makeUser();

    expect(await resolveReview(queueId, reviewer, "approve")).toBe("resolved");

    expect(await resolveReview(queueId, reviewer, "remove")).toBe(
      "already_resolved",
    );
  });

  it("answers an approved row as already settled when it is opened", async () => {
    // The case above, one level down: there the decision's own settle,
    // which holds to a pending row, would also refuse the second press, so
    // it cannot tell whether the read names `approved`. Opened with no
    // page's row to hold to, only the status can say it is settled.
    const { queueId } = await queuedEntry();
    expect(await resolveReview(queueId, await makeUser(), "approve")).toBe(
      "resolved",
    );

    expect(await openRow(queueId)).toBe("already_resolved");
  });

  it("refuses to resolve the same row twice", async () => {
    const { queueId } = await queuedEntry();
    const reviewer = await makeUser();

    expect(await resolveReview(queueId, reviewer, "remove")).toBe("resolved");
    // The stale tab again — and this time the damage would be reversing a
    // removal, so the answer has to be distinguishable from success.
    expect(await resolveReview(queueId, reviewer, "approve")).toBe(
      "already_resolved",
    );
  });

  it("reports a queue id that does not exist as not_found", async () => {
    expect(await resolveReview(newUlid(), await makeUser(), "approve")).toBe(
      "not_found",
    );
  });

  it("hides a removed product so it drops out of autocomplete", async () => {
    const productId = await makeProduct();

    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "product",
          subjectId: productId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    await resolveReview(queued.id, await makeUser(), "remove");

    const [row] = await core()
      .select({ status: products.status })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    expect(row?.status).toBe("hidden");
  });
});

/**
 * A product three runners reported, its queue row and its reporters.
 */
async function reportedProduct(): Promise<{
  productId: string;
  queueId: string;
}> {
  const productId = await makeProduct();
  for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "product",
        subjectId: productId,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );
  }
  const [queued] = await pendingReviewQueue();
  if (!queued) throw new Error("nothing queued");
  return { productId, queueId: queued.id };
}

async function queueRow(queueId: string) {
  const [row] = await core()
    .select({
      status: reviewQueue.status,
      resolvedBy: reviewQueue.resolvedBy,
    })
    .from(reviewQueue)
    .where(eq(reviewQueue.id, queueId));
  return row;
}

async function noticesOfKind(kind: string): Promise<number> {
  const rows = await core()
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.kind, kind));
  return rows.length;
}

describe("two decisions on one row (SA-L11)", () => {
  beforeEach(resetSafetyTables);

  it("lands one of two that read the row together, whole", async () => {
    const { productId, queueId } = await reportedProduct();
    const [approver, remover] = [await makeUser(), await makeUser()];

    // Both read the row open before either batch runs.
    const outcomes = await Promise.all([
      resolveReview(queueId, approver, "approve"),
      resolveReview(queueId, remover, "remove"),
    ]);

    expect(outcomes).toContain("resolved");
    expect(outcomes).toContain("already_resolved");
    const won = outcomes[0] === "resolved" ? "approve" : "remove";
    const row = await queueRow(queueId);
    expect(row).toStrictEqual(
      won === "approve"
        ? { status: "approved", resolvedBy: approver }
        : { status: "removed", resolvedBy: remover },
    );
    const [product] = await core()
      .select({ status: products.status })
      .from(products)
      .where(eq(products.id, productId));
    expect(product?.status).toBe(won === "approve" ? "active" : "hidden");
    // Only the winner's reporters' notices: "kept" or "removed", not both.
    expect(await noticesOfKind("report_kept")).toBe(
      won === "approve" ? autoHideReporterThreshold() : 0,
    );
    expect(await noticesOfKind("report_removed")).toBe(
      won === "approve" ? 0 : autoHideReporterThreshold(),
    );
  });

  it("settles nothing on a row a new report re-opened since it was read", async () => {
    const { entryId, queueId } = await queuedEntry();
    // Opened a while ago, so the re-open below moves `opened_at`.
    await core()
      .update(reviewQueue)
      .set({ openedAt: nowSeconds() - 600 })
      .where(eq(reviewQueue.id, queueId));

    const reviewer = await makeUser();
    const [outcome] = await Promise.all([
      resolveReview(queueId, reviewer, "approve"),
      core()
        .update(reviewQueue)
        .set({ openedAt: nowSeconds() })
        .where(eq(reviewQueue.id, queueId)),
    ]);

    expect(outcome).toBe("already_resolved");
    const row = await queueRow(queueId);
    expect(row?.status).toBe("pending");
    expect(await statusOf(entryId)).toBe("hidden_pending_review");
    expect(await noticesOfKind("report_kept")).toBe(0);
  });

  it("settles nothing on a row whose source changed since it was read", async () => {
    const { entryId, queueId } = await queuedEntry();

    const reviewer = await makeUser();
    const [outcome] = await Promise.all([
      resolveReview(queueId, reviewer, "approve"),
      core()
        .update(reviewQueue)
        .set({ source: "classifier" })
        .where(eq(reviewQueue.id, queueId)),
    ]);

    expect(outcome).toBe("already_resolved");
    const row = await queueRow(queueId);
    expect(row?.status).toBe("pending");
    expect(await statusOf(entryId)).toBe("hidden_pending_review");
  });

  it("settles nothing on a row re-opened for another reason since the page showed it", async () => {
    const { entryId, queueId } = await queuedEntry();
    const shown = {
      openedAt: 1,
      source: "classifier",
      readAt: nowSeconds(),
    } as const;

    expect(
      await resolveReview(queueId, await makeUser(), "approve", shown),
    ).toBe("already_resolved");

    const row = await queueRow(queueId);
    expect(row?.status).toBe("pending");
    expect(await statusOf(entryId)).toBe("hidden_pending_review");
    expect(await noticesOfKind("report_kept")).toBe(0);
  });

  it("tells a re-open in the same second apart by its source", async () => {
    const { queueId } = await queuedEntry();
    const [row] = await core()
      .select({ openedAt: reviewQueue.openedAt })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId));
    const sameSecond = row?.openedAt ?? 0;

    expect(
      await resolveReview(queueId, await makeUser(), "approve", {
        openedAt: sameSecond,
        source: "classifier",
        readAt: nowSeconds(),
      }),
    ).toBe("already_resolved");
    expect(
      await resolveReview(queueId, await makeUser(), "approve", {
        openedAt: sameSecond - 1,
        source: "reports",
        readAt: nowSeconds(),
      }),
    ).toBe("already_resolved");
    expect(
      await resolveReview(queueId, await makeUser(), "approve", {
        openedAt: sameSecond,
        source: "reports",
        readAt: nowSeconds(),
      }),
    ).toBe("resolved");
  });

  it("never settles a row already settled", async () => {
    const { queueId } = await reportedProduct();
    const first = await makeUser();
    await resolveReview(queueId, first, "remove");

    await core().batch([
      reviewResolution(core(), queueId, await makeUser(), "approved"),
    ]);

    expect(await queueRow(queueId)).toStrictEqual({
      status: "removed",
      resolvedBy: first,
    });
  });
});

describe("what a decision writes", () => {
  beforeEach(resetSafetyTables);

  it("stamps the claiming reviewer on the row", async () => {
    const { queueId } = await queuedEntry();
    const reviewer = await makeUser();

    await claimForReview(queueId, reviewer, "reports");

    // Not just "reviewing": the row must name WHO, or a second tab
    // cannot tell whether it is looking at its own claim.
    const [row] = await core()
      .select({
        status: reviewQueue.status,
        resolvedBy: reviewQueue.resolvedBy,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId))
      .limit(1);
    expect(row?.status).toBe("reviewing");
    expect(row?.resolvedBy).toBe(reviewer);
  });

  it("stamps a resolution time, so a queue row records when it was settled", async () => {
    const { queueId } = await queuedEntry();
    const before = nowSeconds();

    await resolveReview(queueId, await makeUser(), "approve");

    const [row] = await core()
      .select({
        status: reviewQueue.status,
        resolvedAt: reviewQueue.resolvedAt,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId))
      .limit(1);
    // Bounded on both sides, because every column in this schema counts
    // seconds: a millisecond value is still "greater than before" and
    // would sort this row ahead of everything for the next thousand
    // years.
    expect(row?.resolvedAt).toBeGreaterThanOrEqual(before - 5);
    expect(row?.resolvedAt).toBeLessThanOrEqual(before + 5);
    // The approving half of the queue row's own status. The removing
    // half is asserted above; without this one, a rule that wrote
    // "removed" whatever the reviewer chose would pass.
    expect(row?.status).toBe("approved");
  });

  it("records the queue row's own creation time", async () => {
    const before = nowSeconds();
    await queuedEntry();

    const [queued] = await pendingReviewQueue();

    // The queue is read oldest-first, so a wrong timestamp reorders a
    // reviewer's worklist — and in seconds, like every other time column
    // here, or it reorders it just as badly by being a thousand times
    // too large.
    expect(queued?.createdAt).toBeGreaterThanOrEqual(before - 5);
    expect(queued?.createdAt).toBeLessThanOrEqual(before + 5);
  });

  it("is opened when it is created (design 164)", async () => {
    const { queueId } = await queuedEntry();

    const [row] = await core()
      .select({
        createdAt: reviewQueue.createdAt,
        openedAt: reviewQueue.openedAt,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId));

    expect(row?.openedAt).toBe(row?.createdAt);
  });

  it("approving a product puts it back in autocomplete", async () => {
    const productId = await makeProduct();
    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "product",
          subjectId: productId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    await resolveReview(queued.id, await makeUser(), "approve");

    // The other half of the product path: removing hides it, and
    // approving must put it back rather than leave it hidden forever.
    const [row] = await core()
      .select({ status: products.status })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    expect(row?.status).toBe("active");
  });

  it("hides a reported photo when the threshold is crossed", async () => {
    const photoId = await reportedPhoto();

    // The same state a classifier flag produces, and for the same
    // reason: not public, a person will look. Before this, three people
    // could report a photo and it stayed up.
    expect(await photoStatusOf(photoId)).toBe("hidden_pending_review");
  });

  it("settles a removed photo out of public view for good", async () => {
    const photoId = await reportedPhoto();
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    expect(await resolveReview(queued.id, await makeUser(), "remove")).toBe(
      "resolved",
    );

    // `flagged`, not `hidden_pending_review`: the latter promises a
    // person will look, and a person just did. Neither is `pass`, so the
    // public sees neither.
    expect(await photoStatusOf(photoId)).toBe("flagged");
    expect(await pendingReviewCount()).toBe(0);
  });

  it("sends an approved photo back to be screened, not straight to the public", async () => {
    const photoId = await reportedPhoto();
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    await resolveReview(queued.id, await makeUser(), "approve");

    // NOT `pass`. A photo can reach this queue having never been
    // screened, and approving straight to `pass` would publish bytes no
    // classifier ever saw — fail open for the owner, closed for the
    // public. `pending` is what the retry sweep reads.
    expect(await photoStatusOf(photoId)).toBe("pending");
    const [stillPending] = await pendingEntryPhotos();
    expect(stillPending?.photoId).toBe(photoId);
  });

  it("publishes a photo the classifier sent here, so screening does not send it back", async () => {
    const author = await makeUser();
    const entryId = await makeEntry({
      userId: author,
      runId: await makeRun({ userId: author }),
      audience: "runners",
    });
    const photoId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId,
        photoKey: `entries/${author}/${entryId}/${photoId}`,
        position: 0,
        screenStatus: "hidden_pending_review",
      });
    const queueId = newUlid();
    await core().insert(reviewQueue).values({
      id: queueId,
      subjectType: "photo",
      subjectId: photoId,
      source: "classifier",
      status: "pending",
      createdAt: nowSeconds(),
    });

    expect(await resolveReview(queueId, await makeUser(), "approve")).toBe(
      "resolved",
    );

    expect(await photoStatusOf(photoId)).toBe("pass");
    expect(await pendingEntryPhotos()).toStrictEqual([]);
  });

  it("leaves a reported profile's own rows alone", async () => {
    // `subjectWriters` has no profile branch on purpose: removing a
    // person is a ban, with its own path and its own notice. A resolve
    // here must settle the queue row and touch nothing else.
    const subject = await makeVerifiedUser();
    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "profile",
          subjectId: subject,
          reason: "harassment",
        },
        oweInCore,
        noPurge,
      );
    }
    const [queued] = await pendingReviewQueue();
    if (!queued) throw new Error("nothing queued");

    expect(await resolveReview(queued.id, await makeUser(), "remove")).toBe(
      "resolved",
    );
    expect(await pendingReviewCount()).toBe(0);
  });
});

/**
 * A pending row created at `createdAt`, and, when `intimateAt` is given,
 * an intimate-image report on its subject filed then.
 */
async function rowAt(createdAt: number, intimateAt?: number) {
  const id = newUlid();
  const subjectId = newUlid();
  await core()
    .insert(reviewQueue)
    .values({
      id,
      subjectType: "entry",
      subjectId,
      source: intimateAt === undefined ? "classifier" : "reports",
      status: "pending",
      createdAt,
      openedAt: createdAt,
    });
  if (intimateAt !== undefined) {
    await core().insert(reports).values({
      id: newUlid(),
      reporterId: newUlid(),
      subjectType: "entry",
      subjectId,
      reason: "intimate",
      createdAt: intimateAt,
    });
  }
  return id;
}

/**
 * A thing of each kind Review can be about, belonging to `owner`: the
 * subject a row names.
 */
const subjectOwnedBy = {
  profile: (owner: string) => Promise.resolve(owner),
  entry: async (owner: string) =>
    makeEntry({ userId: owner, runId: await makeRun({ userId: owner }) }),
  photo: async (owner: string) => {
    const entryId = await makeEntry({
      userId: owner,
      runId: await makeRun({ userId: owner }),
    });
    const photoId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId,
        photoKey: `entries/${owner}/${entryId}/${photoId}`,
        position: 0,
      });
    return photoId;
  },
  garment: async (owner: string) => {
    const itemId = newUlid();
    await core()
      .insert(wardrobeItems)
      .values({
        id: itemId,
        userId: owner,
        category: "top",
        type: "tee",
        name: "Tee",
        photoKey: `items/${owner}/${itemId}/original`,
        origin: "manual",
        createdAt: 1,
      });
    return itemId;
  },
} as const;

async function pendingRowAbout(
  subjectType: ReviewSubjectType,
  subjectId: string,
): Promise<string> {
  const id = newUlid();
  await core().insert(reviewQueue).values({
    id,
    subjectType,
    subjectId,
    source: "classifier",
    status: "pending",
    createdAt: 100,
    openedAt: 100,
  });
  return id;
}

/**
Closes the account at `bannedAt`, or reopens it when that is left out.
*/
async function setClosed(userId: string, bannedAt?: number) {
  await core()
    .update(userProfiles)
    .set({ bannedAt: orSqlNull(bannedAt) })
    .where(eq(userProfiles.userId, userId));
}

async function reviewIds(): Promise<string[]> {
  const rows = await pendingReviewQueue();
  return rows.map((row) => row.id);
}

describe("a closed account's rows", () => {
  beforeEach(resetSafetyTables);

  it.each(["profile", "entry", "photo", "garment"] as const)(
    "leave Review and its count while the %s's owner is closed, and come back as they were",
    async (subjectType) => {
      const owner = await makeUser();
      const rowId = await pendingRowAbout(
        subjectType,
        await subjectOwnedBy[subjectType](owner),
      );
      const other = await pendingRowAbout(
        subjectType,
        await subjectOwnedBy[subjectType](await makeUser()),
      );

      await setClosed(owner, 500);
      expect(await reviewIds()).toStrictEqual([other]);
      expect(await pendingReviewCount()).toBe(1);

      await setClosed(owner);
      expect(new Set(await reviewIds())).toStrictEqual(new Set([rowId, other]));
      expect(await pendingReviewCount()).toBe(2);
      const row = await queueRow(rowId);
      expect(row?.status).toBe("pending");
    },
  );

  it("leave a row on the removal clock on the page and in its count, whatever its owner's state", async () => {
    const owner = await makeUser();
    const entryId = await subjectOwnedBy.entry(owner);
    const rowId = await pendingRowAbout("entry", entryId);
    await pendingRowAbout("entry", await subjectOwnedBy.entry(owner));
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: 100,
      });
    await setClosed(owner, 500);

    // The owner's other row, on no clock, stays off.
    expect(await reviewIds()).toStrictEqual([rowId]);
    expect(await pendingReviewCount()).toBe(1);
  });

  it("leave a product's row where it is, since a product has no owner", async () => {
    const productId = await makeProduct();
    const rowId = await pendingRowAbout("product", productId);
    const [creator] = await core()
      .select({ id: products.createdBy })
      .from(products)
      .where(eq(products.id, productId));
    await setClosed(creator?.id ?? "", 500);

    expect(await reviewIds()).toStrictEqual([rowId]);
  });
});

describe("the queue itself", () => {
  beforeEach(resetSafetyTables);

  it("lists a row on the removal clock that the page's limit cut, once", async () => {
    const first = await rowAt(100);
    const second = await rowAt(200);
    const onTheClock = await rowAt(300, 300);

    const page = await pendingReviewQueue({ limit: 2 });
    const ids = page.map((row) => row.id);

    expect(ids).toStrictEqual([first, second, onTheClock]);
  });

  it("does not list a row on the clock twice when the page has it", async () => {
    const onTheClock = await rowAt(100, 100);
    const later = await rowAt(200);

    const page = await pendingReviewQueue({ limit: 2 });
    const ids = page.map((row) => row.id);

    expect(ids).toStrictEqual([onTheClock, later]);
  });

  it("lists only the rows with an at-once report past the page's limit", async () => {
    const onTheClock = await rowAt(100, 100);
    await rowAt(200);

    const page = await pendingReviewQueue({ limit: 1 });
    const ids = page.map((row) => row.id);

    expect(ids).toStrictEqual([onTheClock]);
  });

  it("lists every row on the clock past the page's limit, most pressing first, and only pending ones", async () => {
    const oldest = await rowAt(100);
    const lessPressing = await rowAt(200, 500);
    const morePressing = await rowAt(300, 400);
    const decided = await rowAt(50, 50);
    await core()
      .update(reviewQueue)
      .set({ status: "approved" })
      .where(eq(reviewQueue.id, decided));

    const page = await pendingReviewQueue({ limit: 1 });
    const ids = page.map((row) => row.id);

    expect(ids).toStrictEqual([oldest, morePressing, lessPressing]);
  });

  it("lists a row on the clock filed after as many on the clock as the page's limit", async () => {
    const pile = [await rowAt(100, 100), await rowAt(200, 200)];
    const later = await rowAt(300, 300);

    const page = await pendingReviewQueue({ limit: 2 });
    const ids = page.map((row) => row.id);

    expect(ids).toStrictEqual([...pile, later]);
  });

  it("reads a page of more than 100 rows, fingerprint holds included", async () => {
    await Promise.all(
      Array.from({ length: 100 }, (_, index) => rowAt(index + 1)),
    );
    const onTheClock = await rowAt(500, 500);
    await core().update(reviewQueue).set({ source: "fingerprint" });

    const page = await pendingReviewQueue({ limit: 100 });

    expect(page).toHaveLength(101);
    expect(page.at(-1)?.id).toBe(onTheClock);
  });

  it("gives each row the time it last went in front of a person", async () => {
    await rowAt(100);
    await core().update(reviewQueue).set({ openedAt: 900 });

    const [row] = await pendingReviewQueue();

    expect(row?.openedAt).toBe(900);
  });

  it("is one row per subject, however many people reported it", async () => {
    const { entryId } = await queuedEntry();
    // A fourth reporter on an already-queued entry.
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "harassment",
      },
      oweInCore,
      noPurge,
    );

    expect(await pendingReviewCount()).toBe(1);
  });

  it("re-opens a subject reported again after being approved", async () => {
    const { entryId, queueId } = await queuedEntry();
    const reviewer = await makeUser();
    await resolveReview(queueId, reviewer, "approve");
    expect(await pendingReviewCount()).toBe(0);

    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
        },
        oweInCore,
        noPurge,
      );
    }

    // Settled last week is not settled forever, and the reviewer must see
    // it as pending rather than as already decided.
    expect(await pendingReviewCount()).toBe(1);
    const [row] = await core()
      .select({
        resolvedBy: reviewQueue.resolvedBy,
        resolvedAt: reviewQueue.resolvedAt,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.subjectId, entryId))
      .limit(1);
    // The previous reviewer's stamp is cleared, or the re-opened row would
    // read as "someone already looked at this".
    expect(row?.resolvedBy).toBeNull();
    expect(row?.resolvedAt).toBeNull();
  });

  it("re-opens now, keeping when it was first created (design 164)", async () => {
    const { entryId, queueId } = await queuedEntry();
    await resolveReview(queueId, await makeUser(), "approve");
    await core()
      .update(reviewQueue)
      .set({ createdAt: 1000, openedAt: 1000 })
      .where(eq(reviewQueue.id, queueId));
    const before = nowSeconds();

    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
        },
        oweInCore,
        noPurge,
      );
    }

    const [row] = await core()
      .select({
        createdAt: reviewQueue.createdAt,
        openedAt: reviewQueue.openedAt,
      })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, queueId));
    // What the hold breakers count: a re-hide is a hold this hour, though
    // the row's first opening was long ago.
    expect(row?.createdAt).toBe(1000);
    expect(row?.openedAt).toBeGreaterThanOrEqual(before);
    expect(row?.openedAt).toBeLessThanOrEqual(before + 5);
  });

  it("carries what was alleged and how many people said it", async () => {
    const { entryId } = await queuedEntry();
    // A fourth reporter, with a different reason.
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );

    const [queued] = await pendingReviewQueue();

    // The reviewer's entire basis for a decision. Three people said the
    // photo was explicit and a fourth said it was spam; a row that
    // carried neither fact would be a subject type and a ULID.
    expect(queued?.reporterCount).toBe(autoHideReporterThreshold() + 1);
    expect(
      [...(queued?.reasons ?? [])].toSorted((one, other) =>
        one.localeCompare(other),
      ),
    ).toEqual(["explicit", "spam"]);
  });

  it("counts people, not reports, the way the threshold does", async () => {
    const { entryId } = await queuedEntry();
    const repeater = await makeUser();
    await fileReport(
      {
        reporterId: repeater,
        subjectType: "entry",
        subjectId: entryId,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );
    await fileReport(
      {
        reporterId: repeater,
        subjectType: "entry",
        subjectId: entryId,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );

    // One person reporting twice is one person — the same rule that
    // decides the auto-hide. A reviewer reading "5 people" about four
    // would weigh it differently, which is the whole reason the count is
    // on the row.
    const queue = await pendingReviewQueue();
    expect(queue[0]?.reporterCount).toBe(autoHideReporterThreshold() + 1);
  });

  it("does not attribute one subject's reports to another", async () => {
    const first = await queuedEntry();
    await queuedEntry();
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: first.entryId,
        reason: "not_theirs",
      },
      oweInCore,
      noPurge,
    );

    // The join is on subject type AND id. Getting it wrong pools every
    // report in the table onto every row, which reads as unanimity.
    const queue = await pendingReviewQueue();
    expect(queue[0]?.reporterCount).toBe(autoHideReporterThreshold() + 1);
    expect(queue[1]?.reporterCount).toBe(autoHideReporterThreshold());
    expect(queue[1]?.reasons).not.toContain("not_theirs");
  });

  it("keeps a row nobody reported, and says nobody did", async () => {
    // A classifier-sourced row has no reports at all. An inner join
    // would drop it from the queue entirely — a photo the model hid that
    // no person ever sees again.
    await enqueueClassifierRow();

    const [queued] = await pendingReviewQueue();
    expect(queued?.source).toBe("classifier");
    expect(queued?.reporterCount).toBe(0);
    expect(queued?.reasons).toEqual([]);
    // Its subject id names no row — the classifier row here stands for a
    // photo that has since been deleted. The row still has to render, so
    // "nothing found" is an empty subject rather than a missing one.
    expect(queued?.subject).toEqual({ photoKeys: [] });
  });

  it("carries the photo a reported photo actually is", async () => {
    await reportedPhoto();

    const [queued] = await pendingReviewQueue();

    // The subject that most needs looking at was the one the queue showed
    // nothing for: a type and a ULID. A reviewer pressing Approve on that
    // is approving an identifier.
    expect(queued?.subject.photoKeys).toHaveLength(1);
    expect(queued?.subject.photoKeys[0]).toMatch(/^entries\//u);
  });

  it("carries a reported entry's photos, in the order they were posted", async () => {
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    for (const position of [1, 0]) {
      await core()
        .insert(entryPhotos)
        .values({
          id: newUlid(),
          entryId,
          photoKey: `entries/${author}/${entryId}/${String(position)}`,
          position,
        });
    }
    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
        },
        oweInCore,
        noPurge,
      );
    }

    const [queued] = await pendingReviewQueue();

    // Inserted out of order on purpose: a kit posted as two photos is one
    // thing to judge, and judging it out of order is judging something
    // else.
    expect(queued?.subject.photoKeys).toEqual([
      `entries/${author}/${entryId}/0`,
      `entries/${author}/${entryId}/1`,
    ]);
  });

  it("names whose photo or entry it is, for the CSAM question (round 29 #3)", async () => {
    const author = await makeUser({ username: "n8" });
    const bare = await makeEntry({
      userId: author,
      runId: await makeRun({ userId: author }),
      audience: "runners",
    });
    const pictured = await makeEntry({
      userId: author,
      runId: await makeRun({ userId: author }),
      audience: "runners",
    });
    const photoId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId: pictured,
        photoKey: `entries/${author}/${pictured}/0`,
        position: 0,
      });
    for (const [subjectType, subjectId] of [
      ["entry", bare],
      ["entry", pictured],
      ["photo", photoId],
    ] as const) {
      for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
        await fileReport(
          {
            reporterId: await makeUser(),
            subjectType,
            subjectId,
            reason: "explicit",
          },
          oweInCore,
          noPurge,
        );
      }
    }

    const queue = await pendingReviewQueue();
    const subjectOf = (id: string) =>
      queue.find((row) => row.subjectId === id)?.subject;

    // "@n8's account stays open": the author, not a reporter, and on an
    // entry with no photo as much as on one with.
    // Each names the kit it opens, the photo's being its kit.
    expect(subjectOf(bare)).toStrictEqual({
      photoKeys: [],
      owner: "n8",
      kitId: bare,
    });
    expect(subjectOf(pictured)).toStrictEqual({
      photoKeys: [`entries/${author}/${pictured}/0`],
      owner: "n8",
      kitId: pictured,
    });
    expect(subjectOf(photoId)).toStrictEqual({
      photoKeys: [`entries/${author}/${pictured}/0`],
      owner: "n8",
      kitId: pictured,
    });
  });

  it("names nobody when the author has no handle yet", async () => {
    const author = await makeUser();
    await core()
      .update(userProfiles)
      .set({ username: orSqlNull(undefined) })
      .where(eq(userProfiles.userId, author));
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    const photoId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId,
        photoKey: `entries/${author}/${entryId}/0`,
        position: 0,
      });
    for (const [subjectType, subjectId] of [
      ["entry", entryId],
      ["photo", photoId],
    ] as const) {
      for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
        await fileReport(
          {
            reporterId: await makeUser(),
            subjectType,
            subjectId,
            reason: "explicit",
          },
          oweInCore,
          noPurge,
        );
      }
    }

    const queue = await pendingReviewQueue();

    // Undefined, never null: the quiet line is left out rather than
    // naming "@null".
    expect(queue.map((row) => row.subject.owner)).toStrictEqual([
      undefined,
      undefined,
    ]);
  });

  it("still shows a photo whose entry has gone, naming nobody", async () => {
    // No foreign key holds `entry_photos.entry_id`, so this row is
    // possible; a classifier flag on it is the queue row that reaches it.
    const photoId = newUlid();
    const orphanKey = `entries/${newUlid()}/${newUlid()}/0`;
    await core().insert(entryPhotos).values({
      id: photoId,
      entryId: newUlid(),
      photoKey: orphanKey,
      position: 0,
    });
    await core().insert(reviewQueue).values({
      id: newUlid(),
      subjectType: "photo",
      subjectId: photoId,
      source: "classifier",
      status: "pending",
      createdAt: nowSeconds(),
    });

    const [queued] = await pendingReviewQueue();

    // The image is what is being judged; the author is a line of text.
    // An inner join to the entry dropped both.
    // And no kit to open.
    expect(queued?.subject).toStrictEqual({
      photoKeys: [orphanKey],
      owner: undefined,
      kitId: undefined,
    });
  });

  it("names a reported runner and a reported product", async () => {
    const subject = await makeVerifiedUser();
    await core()
      .update(userProfiles)
      .set({ username: "mark_t" })
      .where(eq(userProfiles.userId, subject));
    const productId = await makeProduct();
    for (const [subjectType, subjectId] of [
      ["profile", subject],
      ["product", productId],
    ] as const) {
      for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
        await fileReport(
          {
            reporterId: await makeUser(),
            subjectType,
            subjectId,
            reason: "spam",
          },
          oweInCore,
          noPurge,
        );
      }
    }

    const queue = await pendingReviewQueue();

    // Words are the whole content of these two, the way pixels are of a
    // photo. "product · 01M2P5…" tells a reviewer nothing they can weigh.
    const labels = queue.map((row) => row.subject.label);
    expect(labels).toContain("mark_t");
    expect(labels).toContain("Some Shoe");
    // And no photos: a name is the whole content of these rows, and a
    // stray key would put an empty frame on one, which reads as an image
    // that failed to load rather than as a row with no image.
    expect(queue.every((row) => row.subject.photoKeys.length === 0)).toBe(true);
  });

  it("looks a subject up by its type, not by its id alone", async () => {
    // A product whose id IS a runner's id. Nothing forbids it — user ids
    // and product ids are different namespaces that happen to share a
    // column type — and a lookup keyed on the id alone would label the
    // reported runner with the product's name.
    const subject = await makeVerifiedUser();
    await core()
      .update(userProfiles)
      .set({ username: "mark_t" })
      .where(eq(userProfiles.userId, subject));
    await makeProduct(subject);
    for (let n = 0; n < autoHideReporterThreshold(); n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "profile",
          subjectId: subject,
          reason: "harassment",
        },
        oweInCore,
        noPurge,
      );
    }

    const [queued] = await pendingReviewQueue();

    expect(queued?.subject.label).toBe("mark_t");
  });

  it("returns the oldest decision first", async () => {
    const first = await queuedEntry();
    const second = await queuedEntry();

    const queue = await pendingReviewQueue();
    expect(queue.map((row) => row.subjectId)).toEqual([
      first.entryId,
      second.entryId,
    ]);
    expect(queue.every((row) => row.source === "reports")).toBe(true);
  });
});

describe("reading the reasons back out of one column", () => {
  it("keeps the ones this app knows", () => {
    expect(reasonsFrom("explicit,spam")).toEqual(["explicit", "spam"]);
    // A profile's own (R55·214) reach the Desk too.
    expect(reasonsFrom("offensive,impersonation,harassment")).toEqual([
      "offensive",
      "impersonation",
      "harassment",
    ]);
  });

  it("gives back nothing for a subject nobody reported", () => {
    // SQLite's `group_concat` over no rows is NULL, which is what a
    // classifier-sourced row produces. Not an edge case — it is half
    // the queue's sources.
    const nothing = z.null().parse(JSON.parse("null"));
    expect(reasonsFrom(nothing)).toEqual([]);
  });

  it("drops a value it does not recognise rather than rendering a blank", () => {
    // The column comes back as one opaque string. A reason this app no
    // longer knows about would reach a label lookup and render as
    // nothing, and a reviewer cannot tell a blank line from a reason
    // with no words.
    expect(reasonsFrom("explicit,retired_reason,")).toEqual(["explicit"]);
  });
});

/**
`openSubject`'s hold on an open row of its own.
*/
async function heldTo() {
  const id = newUlid();
  await core().insert(reviewQueue).values({
    id,
    subjectType: "entry",
    subjectId: newUlid(),
    source: "reports",
    status: "pending",
    createdAt: 1,
    openedAt: 1,
  });
  const subject = await openSubject(id, {
    openedAt: 1,
    source: "reports",
    readAt: 1,
  });
  if (subject === undefined) throw new Error("not open");
  return subject.heldTo;
}

describe("what holds a takedown to the row the page showed", () => {
  beforeEach(resetSafetyTables);

  it("knows its own refusal, as workerd's D1 words it", async () => {
    const { refused } = await heldTo();
    expect(
      refused(
        new Error(
          "NOT NULL constraint failed: review_queue.status: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_NOTNULL)",
        ),
      ),
    ).toBe(true);
  });

  it("knows it wrapped, wherever the words sit", async () => {
    const { refused } = await heldTo();
    expect(
      refused(
        new Error(
          "D1_ERROR: NOT NULL constraint failed: review_queue.status: SQLITE_CONSTRAINT",
        ),
      ),
    ).toBe(true);
    expect(refused("review_queue.status may not be NULL (NOT NULL)")).toBe(
      true,
    );
  });

  it("does not take another constraint's failure for it", async () => {
    const { refused } = await heldTo();
    expect(
      refused(
        new Error(
          "D1_ERROR: UNIQUE constraint failed: review_queue.subject_type, review_queue.subject_id",
        ),
      ),
    ).toBe(false);
    expect(
      refused(new Error("NOT NULL constraint failed: reports.reason")),
    ).toBe(false);
    expect(refused(new Error("D1 is down"))).toBe(false);
  });

  it("does not take another constraint on the row's status for it", async () => {
    const { refused } = await heldTo();
    expect(
      refused(
        new Error(
          "D1_ERROR: CHECK constraint failed: review_queue.status: SQLITE_CONSTRAINT",
        ),
      ),
    ).toBe(false);
  });

  it("fails its batch once the row is decided, and only then", async () => {
    const { statement } = await heldTo();
    await core().batch([statement]);
    await core().update(reviewQueue).set({ status: "approved" });

    await expect(core().batch([statement])).rejects.toThrow(
      /NOT NULL[\s\S]*review_queue\.status/u,
    );
  });
});

/**
Review with an intimate-report row, a fingerprint garment row and a plain one.
*/
async function threeRows() {
  const owner = await makeUser();
  const reported = await subjectOwnedBy.entry(owner);
  const reportedRow = await pendingRowAbout("entry", reported);
  await core()
    .insert(reports)
    .values({
      id: newUlid(),
      reporterId: await makeUser(),
      subjectType: "entry",
      subjectId: reported,
      reason: "intimate",
      createdAt: nowSeconds(),
    });
  const garmentRow = newUlid();
  await core()
    .insert(reviewQueue)
    .values({
      id: garmentRow,
      subjectType: "garment",
      subjectId: await subjectOwnedBy.garment(owner),
      source: "fingerprint",
      status: "pending",
      createdAt: 100,
      openedAt: 100,
    });
  const plainRow = await pendingRowAbout(
    "entry",
    await subjectOwnedBy.entry(owner),
  );
  return { reportedRow, garmentRow, plainRow };
}

describe("the copies search, on its own", () => {
  beforeEach(resetSafetyTables);

  it("lists every row with its deadline when it fails, marks the rows that would show copies, and reports the surface", async () => {
    const { reportedRow, garmentRow, plainRow } = await threeRows();
    const failure = new Error("D1 took too long");
    const heard: unknown[] = [];

    const rows = await pendingReviewQueue({
      limit: 100,
      copies: {
        report: (error, context) => {
          heard.push([error, context]);
        },
        read: () => Promise.reject(failure),
      },
    });

    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(reportedRow)).toMatchObject({
      copiesUnchecked: true,
    });
    expect(typeof byId.get(reportedRow)?.due).toBe("string");
    expect(byId.get(garmentRow)?.copiesUnchecked).toBe(true);
    expect(byId.get(plainRow)).not.toHaveProperty("copiesUnchecked");
    expect(byId.get(reportedRow)).not.toHaveProperty("otherPhotos");
    expect(heard).toStrictEqual([[failure, { surface: "review-copies" }]]);
  });

  it("lists every row when it fails and no one listens", async () => {
    const { reportedRow } = await threeRows();

    const rows = await pendingReviewQueue({
      limit: 100,
      copies: {
        read: () => Promise.reject(new Error("D1 took too long")),
      },
    });

    expect(rows.find((row) => row.id === reportedRow)?.copiesUnchecked).toBe(
      true,
    );
  });

  it("marks no row when it answers", async () => {
    const { reportedRow } = await threeRows();
    const heard: unknown[] = [];

    const rows = await pendingReviewQueue({
      limit: 100,
      copies: {
        report: (error) => {
          heard.push(error);
        },
      },
    });

    expect(rows.some((row) => "copiesUnchecked" in row)).toBe(false);
    expect(
      rows.find((row) => row.id === reportedRow)?.otherPhotos,
    ).toBeDefined();
    expect(heard).toStrictEqual([]);
  });
});
