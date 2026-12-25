import { eq, sql } from "drizzle-orm";
import {
  anyShownRow,
  batchWithAfter,
  copiesDeleted,
  firstBatchAfter,
  shownRowOf,
} from "./helpers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beforeNextWriteBatch } from "../before-write-batch";
import { deletionLinksOf } from "../../src/modules/account/data/deletion-link";
import { maskedAddress } from "../../src/modules/email";

import { z } from "zod";

import { user } from "../../src/db/schema-auth";
import {
  entryPhotos,
  moderationActions,
  notifications,
  outbox,
  outfitEntries,
  products,
  quarantinedContent,
  reports,
  reviewQueue,
  runs,
  userProfiles,
  usernameHistory,
} from "../../src/db/schema-core";
import { weatherObservations } from "../../src/db/schema-weather";
import { env, primaryCoreDb, weatherDb } from "../../src/env";
import {
  entryPhotoKeyFor,
  quarantineKeyFor,
} from "../../src/lib/entry-photo-key";
import { newUlid, type Ulid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  decideReview,
  moderateContent,
} from "../../src/modules/feed/moderation/moderation";
import {
  deleteEntryPhoto,
  type Report,
} from "../../src/modules/feed/entries/retract";
import { runDayOf } from "../../src/modules/feed/moderation/run-day";
import {
  photoResponse,
  reviewerPhotoResponse,
} from "../../src/modules/feed/entries/photos";
import { accountCount, listAccounts } from "../../src/modules/account/access";
import { forceRename, usernameOf } from "../../src/modules/account/handles";
import { ACCOUNTS_PAGE } from "../../src/modules/account/access/accounts";
import { claimUsername } from "../../src/modules/account/handles/username";
import type { ScreenHandle } from "../../src/modules/account/handles/handle-screen";
import { openSubject } from "../../src/modules/safety/review";
import {
  isCopyrightTakedown,
  removalNotice,
  removalStatements,
} from "../../src/modules/safety/rules";
import {
  isPlaceholderHandle,
  placeholderHandle,
  renameRecord,
} from "../../src/modules/safety/runners";
import { AdminRequiredError } from "../../src/modules/safety/rules/admin";
import { banUser, unbanUser } from "../../src/modules/safety/runners/bans";
import {
  deskRunners,
  runnerCounts,
  runnersAmong,
  type RunnersFilter,
} from "../../src/modules/safety/runners/runners";
import {
  QUARANTINE_PAGE,
  QUARANTINE_RETENTION_SECONDS,
  copiesNoRecordLists,
  preservedKeysOf,
  quarantinedContentFor,
} from "../../src/modules/safety/takedowns/quarantine";
import {
  removalReasons,
  removalReasonSchema,
  removalSentence,
  renameReasonSchema,
} from "../../src/modules/safety/rules/contracts";
import {
  runnersFilterInput,
  unbanUserInput,
  deletionLinkInput,
  takedownInput,
  takedownPress,
} from "../../src/modules/safety/inputs";

import { moderationActionInsertWhere } from "../../src/modules/safety/rules/moderation-actions";
import { noPurge } from "../purge-spy";
import { makeObservation, NOW } from "../feed/helpers";
import { makeEntry, makeRun, makeUser, resetSafetyTables } from "./helpers";
import { purgePublicPages } from "../operator-purge";
import { emailSpy } from "../email-spy";
import { storedByAPress } from "../stored-by-a-press";

// The handle screen (D-72) answers "clear": these tests are about retirement.
const CLEAR: ScreenHandle = () => Promise.resolve("clear");

/**
 * SAF-5, SAF-6 and SAF-8: what the Desk does to content, and what it
 * leaves behind — rows, objects, the audit and the author's notice.
 */

function core() {
  return primaryCoreDb();
}

function quiet(): void {
  // Sentry reports are expected on no path here; the fast path is live.
}

async function stored(prefix: string): Promise<string[]> {
  const listed = await env.MEDIA.list({ prefix });
  return listed.objects.map((object) => object.key);
}

/**
R2 outlives a test; the prefixes these tests read start empty.
*/
async function freshState(): Promise<void> {
  await resetSafetyTables();
  for (const prefix of ["entries/", "quarantine/"]) {
    const keys = await stored(prefix);
    if (keys.length > 0) await env.MEDIA.delete(keys);
  }
}

async function postedPhoto() {
  const author = await makeUser();
  // A real account, so an owed email has someone to go to.
  await core()
    .insert(user)
    .values({
      id: author,
      name: author,
      email: `${author.toLowerCase()}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  const runId = await makeRun({ userId: author });
  const entryId = await makeEntry({
    userId: author,
    runId,
    audience: "runners",
  });
  const photoId = newUlid();
  const key = entryPhotoKeyFor(author, entryId, photoId);
  await env.MEDIA.put(key, new Uint8Array([1, 2, 3]), {
    httpMetadata: { contentType: "image/jpeg" },
  });
  await core().insert(entryPhotos).values({
    id: photoId,
    entryId,
    photoKey: key,
    position: 0,
    screenStatus: "pass",
  });
  await storedByAPress(author, "entry_photo", key);
  return { author, entryId, photoId, key };
}

/**
Another reviewer's decision on the row, landing after the page's read.
*/
async function decided(queueId: string): Promise<void> {
  await core()
    .update(reviewQueue)
    .set({ status: "approved", resolvedBy: "other" })
    .where(eq(reviewQueue.id, queueId));
}

async function auditFor(subjectId: string) {
  return core()
    .select()
    .from(moderationActions)
    .where(eq(moderationActions.subjectId, subjectId));
}

async function noticesFor(userId: string) {
  return core()
    .select({
      kind: notifications.kind,
      subjectId: notifications.subjectId,
      body: notifications.body,
    })
    .from(notifications)
    .where(eq(notifications.userId, userId));
}

async function queued(
  subjectType: "entry" | "photo" | "product" | "profile",
  subjectId: string,
): Promise<Ulid> {
  const id = newUlid();
  await core().insert(reviewQueue).values({
    id,
    subjectType,
    subjectId,
    source: "reports",
    status: "reviewing",
    createdAt: nowSeconds(),
  });
  return id;
}

async function queueStatus(id: string) {
  const [row] = await core()
    .select({ status: reviewQueue.status, resolvedBy: reviewQueue.resolvedBy })
    .from(reviewQueue)
    .where(eq(reviewQueue.id, id));
  return row;
}

/**
 * A quarantine pressed on a page that showed the row before it was
 * opened again for another cause: what it answers, and that the kit's
 * photo, the record and the row are as they were.
 */
async function lateQuarantineOf(subjectType: "entry" | "photo") {
  const { entryId, photoId } = await postedPhoto();
  const subjectId = subjectType === "entry" ? entryId : photoId;
  const queueId = await queued(subjectType, subjectId);
  const shown = await shownRowOf(queueId);

  const outcome = await decideReview(core(), "rev", {
    queueId,
    shown: { ...shown, source: "fingerprint" },
    action: "quarantine",
    reason: "intimate",
  });

  expect(
    await core()
      .select({ id: entryPhotos.id })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId)),
  ).toStrictEqual([{ id: photoId }]);
  expect(await auditFor(subjectId)).toStrictEqual([]);
  expect(await core().select().from(quarantinedContent)).toStrictEqual([]);
  const row = await queueStatus(queueId);
  expect(row?.status).toBe("reviewing");
  return outcome;
}

async function profileOf(userId: string) {
  const [row] = await core()
    .select({
      username: userProfiles.username,
      reason: userProfiles.usernameResetReason,
    })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  return row;
}

async function account(
  email: string,
  username: string,
  joined: number,
): Promise<string> {
  const userId = await makeUser({ username });
  await core()
    .insert(user)
    .values({
      id: userId,
      name: username,
      email,
      emailVerified: true,
      createdAt: new Date(joined * 1000),
      updatedAt: new Date(joined * 1000),
    });
  return userId;
}

/**
The Desk's list, wired as its server function wires it.
*/
async function deskList(filter: {
  query?: string | undefined;
  filter: RunnersFilter["filter"];
}) {
  const accounts = await listAccounts(core(), {
    query: filter.query,
    among: runnersAmong(filter.filter),
  });
  return deskRunners(core(), accounts, async (chunk) =>
    deletionLinksOf(core(), chunk),
  );
}

async function idsFor(filter: {
  query?: string | undefined;
  filter: RunnersFilter["filter"];
}): Promise<string[]> {
  const listed = await deskList(filter);
  return listed.map((runner) => runner.userId);
}

/**
 * The email owed, as the outbox holds it. The sender is made to fail so
 * the fast path leaves the row to read (it would otherwise send and
 * delete it).
 */
async function owedEmails() {
  const rows = await core()
    .select({ dedupeKey: outbox.dedupeKey, payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "email"));
  return rows.map((row) => {
    const payload: unknown = JSON.parse(row.payload);
    return { dedupeKey: row.dedupeKey, payload };
  });
}

/**
Runs `body` as the one admin.
*/
async function asAdmin<T>(admin: string, body: () => Promise<T>): Promise<T> {
  const admins: unknown = env.ADMIN_USER_IDS;
  Reflect.set(env, "ADMIN_USER_IDS", admin);
  try {
    return await body();
  } finally {
    Reflect.set(env, "ADMIN_USER_IDS", admins);
  }
}

describe("the removal reasons (SAF-8's statement of reasons)", () => {
  it("reads each reason's sentence from the one list", () => {
    expect(removalReasons).toStrictEqual(Object.keys(removalStatements));
    expect(removalReasons[0]).toBe("home");
    expect(removalStatements.home).toBe("it shows where someone lives");
  });

  it("says why a missing reason is refused", () => {
    const refused = removalReasonSchema.safeParse("nope");
    expect(refused.error?.issues[0]?.message).toBe(
      "Pick why it's coming down.",
    );
    const rename = renameReasonSchema.safeParse("");
    expect(rename.error?.issues[0]?.message).toBe(
      "Pick why the name has to go.",
    );
  });

  it("writes the author's sentence for a photo and for an entry", () => {
    expect(removalSentence("photo", "home")).toBe(
      "A moderator removed a photo from your run: it shows where someone lives.",
    );
    expect(removalSentence("entry", "spam")).toBe(
      "A moderator removed your run from the feed: it's an ad or spam.",
    );
  });

  it("says a copyright takedown answered a notice, and nothing else does (R-140)", () => {
    expect(removalNotice("photo", "takedown", "copyright")).toBe(
      "We removed this photo after a copyright notice.",
    );
    expect(removalNotice("entry", "takedown", "copyright")).toBe(
      "We removed this entry from the feed after a copyright notice.",
    );
    // A removal request's takedown carries `intimate` (design 136): no
    // copyright notice was ever sent, so the reason is the sentence.
    expect(removalNotice("photo", "takedown", "intimate")).toBe(
      "A moderator removed a photo from your run: it's an intimate image shared without consent.",
    );
    expect(removalNotice("photo", "remove", "copyright")).toBe(
      "A moderator removed a photo from your run: it uses someone else's work.",
    );
    expect(isCopyrightTakedown("takedown", "copyright")).toBe(true);
    expect(isCopyrightTakedown("remove", "copyright")).toBe(false);
    expect(isCopyrightTakedown("takedown", "intimate")).toBe(false);
  });
});

describe("moderateContent: Remove deletes (SAF-5)", () => {
  beforeEach(freshState);
  beforeEach(() => {
    emailSpy().mockRejectedValue(new Error("sender down"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deletes a photo's row and object, and records who, what and why", async () => {
    const { author, entryId, photoId, key } = await postedPhoto();
    const moderator = await makeUser();

    const outcome = await moderateContent(
      core(),
      {
        actorId: moderator,
        action: "remove",
        subjectType: "photo",
        subjectId: photoId,
        reason: "home",
      },
      quiet,
    );

    expect(outcome).toBe("removed");
    expect(
      await core()
        .select()
        .from(entryPhotos)
        .where(eq(entryPhotos.id, photoId)),
    ).toStrictEqual([]);
    expect(await stored(key)).toStrictEqual([]);
    // The entry itself stays — "Your run and verdict stay."
    expect(
      await core()
        .select({ id: outfitEntries.id })
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toHaveLength(1);
    const [audit] = await auditFor(photoId);
    expect(audit).toMatchObject({
      actorId: moderator,
      action: "remove",
      subjectType: "photo",
      subjectOwnerId: author,
      reason: "it shows where someone lives",
    });
    expect(audit?.preservedKey ?? undefined).toBeUndefined();
    expect(await noticesFor(author)).toStrictEqual([
      {
        kind: "content_removed",
        subjectId: photoId,
        body: "A moderator removed a photo from your run: it shows where someone lives.",
      },
    ]);
    // The email is owed in the same batch (round 27 #15, `modules/email`).
    expect(await owedEmails()).toStrictEqual([
      {
        dedupeKey: `content_removed:photo:${photoId}`,
        payload: {
          dedupeKey: `content_removed:photo:${photoId}`,
          email: {
            to: { userId: author },
            template: {
              kind: "content_removed",
              subject: "photo",
              reason: "it shows where someone lives",
              // C8 (D-145): the rule, and that a person found it.
              rule: "home",
              flagged: false,
              // Round 40 C3: the run's day — UTC, with no observation.
              runDay: "Thu, Sep 4",
            },
          },
        },
      },
    ]);
  });

  it("deletes a whole entry with its photos, and settles its open review as the moderator", async () => {
    const { author, entryId, key } = await postedPhoto();
    const moderator = await makeUser();
    const queueId = await queued("entry", entryId);

    await moderateContent(
      core(),
      {
        actorId: moderator,
        action: "remove",
        subjectType: "entry",
        subjectId: entryId,
        reason: "spam",
      },
      quiet,
    );

    expect(
      await core()
        .select()
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toStrictEqual([]);
    expect(await stored(key)).toStrictEqual([]);
    expect(await queueStatus(queueId)).toStrictEqual({
      status: "removed",
      resolvedBy: moderator,
    });
    const [audit] = await auditFor(entryId);
    expect(audit?.subjectOwnerId).toBe(author);
    const [notice] = await noticesFor(author);
    expect(notice?.body).toBe(
      "A moderator removed your run from the feed: it's an ad or spam.",
    );
  });

  it("answers not found for a subject that is not there, and writes nothing", async () => {
    const missing = newUlid();
    const outcome = await moderateContent(
      core(),
      {
        actorId: "m",
        action: "remove",
        subjectType: "entry",
        subjectId: missing,
        reason: "spam",
      },
      quiet,
    );
    expect(outcome).toBe("not_found");
    expect(await auditFor(missing)).toStrictEqual([]);
    const photo = await moderateContent(
      core(),
      {
        actorId: "m",
        action: "remove",
        subjectType: "photo",
        subjectId: missing,
        reason: "spam",
      },
      quiet,
    );
    expect(photo).toBe("not_found");
  });

  it("answers a repeat as already removed, and writes nothing more", async () => {
    const { author, photoId } = await postedPhoto();
    const takedown = {
      actorId: "desk",
      action: "takedown",
      subjectType: "photo",
      subjectId: photoId,
      reason: "copyright",
      notice: "Acme, ref 1",
    } as const;

    expect(await moderateContent(core(), takedown, quiet)).toBe("removed");
    expect(await moderateContent(core(), takedown, quiet)).toBe(
      "already_removed",
    );

    expect(await auditFor(photoId)).toHaveLength(1);
    expect(await noticesFor(author)).toHaveLength(1);
    expect(await owedEmails()).toHaveLength(1);
  });

  it.each([
    ["a photo", "photo"],
    ["a kit", "entry"],
  ] as const)(
    "records one Remove of %s that two read together, and answers the other already removed",
    async (_name, subjectType) => {
      const { author, entryId, photoId } = await postedPhoto();
      const remove = {
        action: "remove",
        subjectType,
        subjectId: subjectType === "photo" ? photoId : entryId,
        reason: "spam",
      } as const;
      beforeNextWriteBatch(async () => {
        expect(
          await moderateContent(core(), { ...remove, actorId: "first" }, quiet),
        ).toBe("removed");
      });

      expect(
        await moderateContent(core(), { ...remove, actorId: "second" }, quiet),
      ).toBe("already_removed");

      expect(await auditFor(remove.subjectId)).toHaveLength(1);
      expect(await noticesFor(author)).toHaveLength(1);
      expect(await owedEmails()).toHaveLength(1);
    },
  );
});

/**
What a removal's owed email carries of the run's day.
*/
const dayTemplate = z.object({ runDay: z.string() });
const owedDaySchema = z.object({ email: z.object({ template: dayTemplate }) });

/**
A posted photo removed, and the run day its email was owed with.
*/
async function owedDay(
  report: Report = quiet,
  homeZone?: string,
): Promise<string> {
  const { author, photoId } = await postedPhoto();
  if (homeZone !== undefined) {
    await core()
      .update(userProfiles)
      .set({ timeZone: homeZone })
      .where(eq(userProfiles.userId, author));
  }
  await moderateContent(
    core(),
    {
      actorId: "desk",
      action: "remove",
      subjectType: "photo",
      subjectId: photoId,
      reason: "home",
    },
    report,
  );
  const [owed] = await owedEmails();
  return owedDaySchema.parse(owed?.payload).email.template.runDay;
}

/**
The contexts a report was made with.
*/
function contextsOf(report: ReturnType<typeof vi.fn<Report>>) {
  return report.mock.calls.map((call) => call[1]);
}

const ANY_STRING: unknown = expect.any(String);

describe("the removal email names the run's day (round 40 C3)", () => {
  beforeEach(freshState);
  beforeEach(() => {
    emailSpy().mockRejectedValue(new Error("sender down"));
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await weatherDb().delete(weatherObservations);
  });

  it("dates it in the run's own zone (R-96)", async () => {
    // 15:33 UTC on Thu Sep 4 is already Friday in Auckland.
    await makeObservation({
      lat: 44.98,
      lng: -93.27,
      startedAt: NOW,
      tempC: 10,
      feelsLikeC: 9,
      timeZone: "Pacific/Auckland",
    });
    expect(await owedDay()).toBe("Fri, Sep 5");
  });

  it("dates it in the run's own zone over its runner's", async () => {
    await makeObservation({
      lat: 44.98,
      lng: -93.27,
      startedAt: NOW,
      tempC: 10,
      feelsLikeC: 9,
      timeZone: "Pacific/Auckland",
    });
    expect(await owedDay(quiet, "America/Chicago")).toBe("Fri, Sep 5");
  });

  it("dates it in the runner's saved zone when the run has no observation (#1578)", async () => {
    // 15:33 UTC on Thu Sep 4 is already Friday in Tokyo, where the runner
    // lives; the runs list dates the run there, and so does the email.
    expect(await owedDay(quiet, "Asia/Tokyo")).toBe("Fri, Sep 5");
  });

  it("dates it in UTC, saying nothing, when the run has no observation", async () => {
    const report = vi.fn<Report>();
    expect(await owedDay(report)).toBe("Thu, Sep 4");
    // The send fails here (the sender is down), and is reported; the day
    // is not.
    expect(contextsOf(report)).not.toContainEqual(
      expect.objectContaining({ surface: "removal-run-day" }),
    );
  });

  it("reports a weather read that fails and still removes, dated in the runner's zone (law 5)", async () => {
    vi.spyOn(env.DIALED_WEATHER, "prepare").mockImplementation(() => {
      throw new Error("weather down");
    });
    const report = vi.fn<Report>();
    expect(await owedDay(report, "Asia/Tokyo")).toBe("Fri, Sep 5");
    expect(contextsOf(report)).toContainEqual({
      surface: "removal-run-day",
      runId: ANY_STRING,
    });
  });

  it("names no day for a run that is not there", async () => {
    expect(await runDayOf(core(), newUlid(), quiet)).toBeUndefined();
  });
});

/**
Someone's report of this photo; the reporter's id.
*/
async function reportedPhoto(photoId: string): Promise<string> {
  const reporterId = await makeUser();
  await core().insert(reports).values({
    id: newUlid(),
    reporterId,
    subjectType: "photo",
    subjectId: photoId,
    reason: "intimate",
    createdAt: NOW,
  });
  return reporterId;
}

describe("a kit's removal tells its photos' reporters (R-162 b)", () => {
  beforeEach(freshState);
  beforeEach(() => {
    emailSpy().mockRejectedValue(new Error("sender down"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tells each photo's reporter it went, once, with the photo it was", async () => {
    const { entryId, photoId } = await postedPhoto();
    const reporterId = await reportedPhoto(photoId);
    const removal = {
      actorId: "desk",
      action: "remove",
      subjectType: "entry",
      subjectId: entryId,
      reason: "home",
    } as const;

    await moderateContent(core(), removal, quiet);
    await moderateContent(core(), removal, quiet);

    expect(await noticesFor(reporterId)).toStrictEqual([
      {
        kind: "report_removed",
        subjectId: photoId,
        body: "We removed what you reported.",
      },
    ]);
  });

  it("tells a photo's reporter nothing when only another photo on the kit goes", async () => {
    const { entryId, photoId } = await postedPhoto();
    const otherId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: otherId,
        entryId,
        photoKey: `entries/x/${entryId}/${otherId}`,
        position: 1,
        screenStatus: "pass",
      });
    const reporterId = await reportedPhoto(otherId);

    await moderateContent(
      core(),
      {
        actorId: "desk",
        action: "remove",
        subjectType: "photo",
        subjectId: photoId,
        reason: "home",
      },
      quiet,
    );

    expect(await noticesFor(reporterId)).toStrictEqual([]);
  });

  it("tells nobody when the kit is quarantined (D-70)", async () => {
    const { entryId, photoId } = await postedPhoto();
    const reporterId = await reportedPhoto(photoId);

    await moderateContent(
      core(),
      {
        actorId: "desk",
        action: "quarantine",
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
      },
      quiet,
    );

    expect(await noticesFor(reporterId)).toStrictEqual([]);
  });
});

describe("quarantine: silent, preserved, admin-only (SAF-5, D-70)", () => {
  beforeEach(freshState);

  it("tells the uploader nothing: no bell row, no email", async () => {
    const { author, photoId } = await postedPhoto();

    await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    expect(await noticesFor(author)).toStrictEqual([]);
    expect(await owedEmails()).toStrictEqual([]);
  });

  it("hides the rows from every read and keeps them, with the uploader, for a year", async () => {
    const { author, entryId, photoId, key } = await postedPhoto();
    const [entryRow] = await core()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    const before = nowSeconds();

    await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
      },
      quiet,
    );

    // Hidden: the rows every read touches are gone.
    expect(
      await core()
        .select()
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toStrictEqual([]);
    expect(
      await core()
        .select()
        .from(entryPhotos)
        .where(eq(entryPhotos.entryId, entryId)),
    ).toStrictEqual([]);
    // Preserved: as they stood, beside the audit row that did it.
    const [kept] = await core().select().from(quarantinedContent);
    const [audit] = await auditFor(entryId);
    expect(kept).toMatchObject({
      moderationActionId: audit?.id,
      subjectType: "entry",
      subjectId: entryId,
      uploaderId: author,
      entryId,
    });
    expect(kept?.quarantinedAt).toBeGreaterThanOrEqual(before);
    expect(kept?.retainUntil).toBe(
      (kept?.quarantinedAt ?? 0) + QUARANTINE_RETENTION_SECONDS,
    );
    expect(QUARANTINE_RETENTION_SECONDS).toBe(31_536_000);
    expect(JSON.parse(kept?.entrySnapshot ?? "")).toStrictEqual({
      entry: [entryRow],
      items: [],
      tags: [],
      // The photo was never screened (design 157 keeps any that were).
      screenings: [],
    });
    const [photo] = z
      .array(
        z.object({
          id: z.string(),
          photoKey: z.string(),
          preservedKey: z.string(),
          uploadedAt: z.number(),
          screenStatus: z.string(),
        }),
      )
      .parse(JSON.parse(kept?.photosSnapshot ?? ""));
    expect(photo).toMatchObject({
      id: photoId,
      photoKey: key,
      preservedKey: quarantineKeyFor(key),
      screenStatus: "pass",
    });
    expect(photo?.uploadedAt).toBeGreaterThanOrEqual(before - 60);
    expect(photo?.uploadedAt).toBeLessThanOrEqual(nowSeconds() + 60);
  });

  it("keeps only the photo in scope, and says when a copy had no bytes", async () => {
    const { entryId, photoId, key } = await postedPhoto();
    const otherId = newUlid();
    await core()
      .insert(entryPhotos)
      .values({
        id: otherId,
        entryId,
        photoKey: `${key}-other`,
        position: 1,
        screenStatus: "pass",
      });
    await env.MEDIA.delete(key);

    await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    const [kept] = await core().select().from(quarantinedContent);
    const photos = z
      .array(z.looseObject({ id: z.string(), photoKey: z.string() }))
      .parse(JSON.parse(kept?.photosSnapshot ?? ""));
    expect(photos).toMatchObject([{ id: photoId, photoKey: key }]);
    expect(photos[0]).not.toHaveProperty("preservedKey");
    expect(photos[0]).not.toHaveProperty("uploadedAt");
  });

  it("is an admin's alone: the record, and the bytes", async () => {
    const { author, photoId, key } = await postedPhoto();
    const admin = await makeUser();
    await moderateContent(
      core(),
      {
        actorId: admin,
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    await expect(quarantinedContentFor(core(), author)).rejects.toThrow(
      AdminRequiredError,
    );
    const refused = await reviewerPhotoResponse(quarantineKeyFor(key), author);
    expect(refused.status).toBe(404);
    const viaRoute = await photoResponse(quarantineKeyFor(key), author);
    expect(viaRoute.status).toBe(404);
    const original = await photoResponse(key, author);
    expect(original.status).toBe(404);

    await asAdmin(admin, async () => {
      const records = await quarantinedContentFor(core(), admin);
      expect(records.map((record) => record.subjectId)).toStrictEqual([
        photoId,
      ]);
      const served = await reviewerPhotoResponse(quarantineKeyFor(key), admin);
      expect(served.status).toBe(200);
    });
  });

  it("reads the newest first, a page at a time", async () => {
    const admin = await makeUser();
    const rows = Array.from({ length: QUARANTINE_PAGE + 1 }, (_, index) => ({
      id: newUlid(),
      moderationActionId: newUlid(),
      subjectType: "photo" as const,
      subjectId: `p${String(index)}`,
      uploaderId: "u",
      entryId: "e",
      entrySnapshot: "{}",
      photosSnapshot: "[]",
      quarantinedAt: index,
      retainUntil: index,
    }));
    for (const row of rows) await core().insert(quarantinedContent).values(row);

    const records = await asAdmin(admin, () =>
      quarantinedContentFor(core(), admin),
    );
    expect(records).toHaveLength(QUARANTINE_PAGE);
    expect(records[0]?.subjectId).toBe(`p${String(QUARANTINE_PAGE)}`);
    expect(QUARANTINE_PAGE).toBe(100);
  });

  it("keeps one object under the quarantine prefix, and nothing under entries/", async () => {
    const { author, entryId, photoId, key } = await postedPhoto();

    await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    expect(await stored(`entries/${author}/${entryId}/`)).toStrictEqual([]);
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    const kept = await env.MEDIA.get(quarantineKeyFor(key));
    expect(kept?.httpMetadata?.contentType).toBe("image/jpeg");
    const [audit] = await auditFor(photoId);
    expect(audit?.action).toBe("quarantine");
    expect(audit?.preservedKey).toBe(quarantineKeyFor(key));
    // Unreachable: the photo route serves rows, and there is none.
    const viaRoute = await photoResponse(quarantineKeyFor(key), author);
    expect(viaRoute.status).toBe(404);
  });

  it("names the entry's quarantine prefix when a whole entry goes", async () => {
    const { author, entryId, key } = await postedPhoto();

    await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
      },
      quiet,
    );

    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    const [audit] = await auditFor(entryId);
    expect(audit?.preservedKey).toBe(
      quarantineKeyFor(`entries/${author}/${entryId}/`),
    );
  });

  it("asks R2 for nothing when a whole entry has no photos", async () => {
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    const media = env.MEDIA;
    const asked: string[] = [];
    Reflect.set(
      env,
      "MEDIA",
      new Proxy(media, {
        get(target, property): unknown {
          return property === "get"
            ? (key: string) => {
                asked.push(key);
                return target.get(key);
              }
            : Reflect.get(target, property, target);
        },
      }),
    );
    try {
      await moderateContent(
        core(),
        {
          actorId: "moderator",
          action: "quarantine",
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
        },
        quiet,
      );
    } finally {
      Reflect.set(env, "MEDIA", media);
    }
    expect(asked).toStrictEqual([]);
  });

  it("skips a photo whose object is already gone", async () => {
    const { photoId, key } = await postedPhoto();
    await env.MEDIA.delete(key);

    const outcome = await moderateContent(
      core(),
      {
        actorId: "moderator",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    expect(outcome).toBe("removed");
    expect(await stored("quarantine/")).toStrictEqual([]);
  });
});

describe("takedown (SAF-6)", () => {
  beforeEach(freshState);
  // Every takedown owes its author an email, and the sender is held down
  // for all of them so the row stays owed where a test reads it. With the
  // first test sending through the local binding for real, the notice
  // tests below found their row already sent, depending on timing.
  beforeEach(() => {
    emailSpy().mockRejectedValue(new Error("sender down"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("hides the object for 30 days and records the notice it answers (D-130)", async () => {
    const { photoId, key } = await postedPhoto();

    await moderateContent(
      core(),
      {
        actorId: "desk",
        action: "takedown",
        subjectType: "photo",
        subjectId: photoId,
        reason: "copyright",
        notice: "Acme Photo Co, ref 2026-114",
      },
      quiet,
    );

    // Kept, so a counter-notice can put it back (copyright-holds.test.ts).
    expect(await stored(key)).toStrictEqual([key]);
    const [audit] = await auditFor(photoId);
    expect(audit).toMatchObject({
      actorId: "desk",
      action: "takedown",
      reason: "it uses someone else's work — Acme Photo Co, ref 2026-114",
    });
  });

  describe("its notice (R-140)", () => {
    it("tells the author it answered a notice, in the bell row and the email (R-140)", async () => {
      const { author, photoId } = await postedPhoto();

      await moderateContent(
        core(),
        {
          actorId: "desk",
          action: "takedown",
          subjectType: "photo",
          subjectId: photoId,
          reason: "copyright",
          notice: "Acme Photo Co, ref 2026-114",
        },
        quiet,
      );

      expect(await noticesFor(author)).toStrictEqual([
        {
          kind: "content_removed",
          subjectId: photoId,
          body: "We removed this photo after a copyright notice.",
        },
      ]);
      const [owed] = await owedEmails();
      // A notice is why, so no rule is named (C8).
      expect(owed?.payload).toStrictEqual({
        dedupeKey: `content_removed:photo:${photoId}`,
        email: {
          to: { userId: author },
          template: {
            kind: "content_removed",
            subject: "photo",
            reason: "it uses someone else's work",
            cause: "copyright_notice",
            flagged: false,
            runDay: "Thu, Sep 4",
          },
        },
      });
    });

    it("gives a removal request's takedown its reason, not a copyright notice", async () => {
      const { author, entryId } = await postedPhoto();

      await moderateContent(
        core(),
        {
          actorId: "desk",
          action: "takedown",
          subjectType: "entry",
          subjectId: entryId,
          reason: "intimate",
          notice: "removal request 01REQUEST",
        },
        quiet,
      );

      expect(await noticesFor(author)).toStrictEqual([
        {
          kind: "content_removed",
          subjectId: entryId,
          body: "A moderator removed your run from the feed: it's an intimate image shared without consent.",
        },
      ]);
      const [owed] = await owedEmails();
      expect(owed?.payload).toStrictEqual({
        dedupeKey: `content_removed:entry:${entryId}`,
        email: {
          to: { userId: author },
          template: {
            kind: "content_removed",
            subject: "entry",
            reason: "it's an intimate image shared without consent",
            rule: "explicit",
            flagged: false,
            runDay: "Thu, Sep 4",
          },
        },
      });
    });
  });

  it("parses the Desk's form, with the schema's own sentences", () => {
    expect(
      takedownInput().safeParse({
        subjectType: "photo",
        subjectId: newUlid(),
        notice: "  ",
      }).error?.issues[0]?.message,
    ).toBe("Say who sent the notice and its reference.");
    expect(
      takedownInput().safeParse({
        subjectType: "run",
        subjectId: newUlid(),
        notice: "x",
      }).error?.issues[0]?.message,
    ).toBe("Pick a photo or an entry.");
    expect(
      takedownInput().safeParse({
        subjectType: "entry",
        subjectId: newUlid(),
        notice: "x".repeat(501),
      }).error?.issues[0]?.message,
    ).toBe("Keep it under 500 characters.");
  });

  it("parses a press as the form and its key, a ULID (law 8b)", () => {
    const form = {
      subjectType: "photo",
      subjectId: newUlid(),
      notice: "Acme, ref 114",
    };
    const idempotencyKey = newUlid();

    expect(takedownPress().parse({ ...form, idempotencyKey })).toStrictEqual({
      ...form,
      idempotencyKey,
    });
    expect(takedownPress().safeParse(form).success).toBe(false);
    expect(
      takedownPress().safeParse({ ...form, idempotencyKey: "a-key" }).error
        ?.issues[0]?.message,
    ).toBe("not a ULID");
    // The form's own rules still hold.
    expect(
      takedownPress().safeParse({ ...form, notice: " ", idempotencyKey }).error
        ?.issues[0]?.message,
    ).toBe("Say who sent the notice and its reference.");
  });
});

/**
 * R2's put, which lets `after` land once the `count`th copy is made:
 * an owner's delete between a quarantine's copy and its read of rows.
 */
function afterCopy(count: number, after: () => Promise<unknown>) {
  const put = env.MEDIA.put.bind(env.MEDIA);
  const seen = { puts: 0 };
  return vi.spyOn(env.MEDIA, "put").mockImplementation(async (...args) => {
    const stored = await put(...args);
    seen.puts += 1;
    if (seen.puts === count) await after();
    return stored;
  });
}

/**
The copies a quarantine's records list, every record's in turn.
*/
async function listedCopies(): Promise<string[]> {
  const records = await core()
    .select({ snapshot: quarantinedContent.photosSnapshot })
    .from(quarantinedContent);
  return records.flatMap(({ snapshot }) => {
    const read = preservedKeysOf(snapshot);
    return read.ok ? read.keys : [];
  });
}

/**
Keys in a fixed order, for comparing sets of them.
*/
function byKey(a: string, b: string): number {
  return a.localeCompare(b);
}

describe("decideReview: the queue's Remove really deletes", () => {
  beforeEach(freshState);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("approves through safety's own path", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);

    const outcome = await decideReview(core(), "rev", {
      queueId: queueId,
      shown: await shownRowOf(queueId),
      action: "approve",
    });

    expect(outcome).toBe("resolved");
    expect(await queueStatus(queueId)).toStrictEqual({
      status: "approved",
      resolvedBy: "rev",
    });
  });

  it("takes nothing down from a row re-opened since the page showed it", async () => {
    const { photoId } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const shown = await shownRowOf(queueId);

    const outcome = await decideReview(core(), "rev", {
      queueId,
      shown: { ...shown, source: "fingerprint" },
      action: "remove",
      reason: "home",
    });

    expect(outcome).toBe("already_resolved");
    expect(
      await core()
        .select({ id: entryPhotos.id })
        .from(entryPhotos)
        .where(eq(entryPhotos.id, photoId)),
    ).toStrictEqual([{ id: photoId }]);
    const row = await queueStatus(queueId);
    expect(row?.status).toBe("reviewing");
  });

  it("quarantines nothing of a kit on a row re-opened since the page showed it", async () => {
    expect(await lateQuarantineOf("entry")).toBe("already_resolved");
  });

  it("quarantines nothing of a photo on a row re-opened since the page showed it", async () => {
    expect(await lateQuarantineOf("photo")).toBe("already_resolved");
  });

  it("takes nothing down when the row is decided between its read and the takedown's batch", async () => {
    const { author, photoId } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const shown = await shownRowOf(queueId);

    const outcome = await decideReview(
      firstBatchAfter(() =>
        core()
          .update(reviewQueue)
          .set({ status: "approved", resolvedBy: "other" })
          .where(eq(reviewQueue.id, queueId)),
      ),
      "rev",
      { queueId, shown, action: "remove", reason: "home" },
    );

    expect(outcome).toBe("already_resolved");
    expect(await queueStatus(queueId)).toStrictEqual({
      status: "approved",
      resolvedBy: "other",
    });
    expect(
      await core()
        .select({ id: entryPhotos.id })
        .from(entryPhotos)
        .where(eq(entryPhotos.id, photoId)),
    ).toStrictEqual([{ id: photoId }]);
    expect(await auditFor(photoId)).toStrictEqual([]);
    expect(await noticesFor(author)).toStrictEqual([]);
  });

  it("takes nothing down when the row is re-opened for another cause in between", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);
    const shown = await shownRowOf(queueId);

    const outcome = await decideReview(
      firstBatchAfter(() =>
        core()
          .update(reviewQueue)
          .set({ source: "fingerprint" })
          .where(eq(reviewQueue.id, queueId)),
      ),
      "rev",
      { queueId, shown, action: "remove", reason: "home" },
    );

    expect(outcome).toBe("already_resolved");
    expect(await auditFor(entryId)).toStrictEqual([]);
  });

  it("passes on a takedown's failure that is not the row's", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);
    const shown = await shownRowOf(queueId);
    const failing = core();
    Reflect.set(failing, "batch", () =>
      Promise.reject(new Error("D1 is down")),
    );

    await expect(
      decideReview(failing, "rev", {
        queueId,
        shown,
        action: "remove",
        reason: "home",
      }),
    ).rejects.toThrow("D1 is down");
  });

  it("records a quarantine whose photo its owner deleted while it was in flight, with its copy", async () => {
    const { author, photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const subject = await openSubject(queueId, await shownRowOf(queueId));
    if (subject === undefined) throw new Error("not open");

    const outcome = await moderateContent(
      batchWithAfter(subject.heldTo.statement, () =>
        deleteEntryPhoto(core(), author, photoId, quiet, noPurge),
      ),
      {
        actorId: "rev",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
        heldTo: subject.heldTo,
      },
      quiet,
    );

    expect(outcome).toBe("removed");
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    const records = await core()
      .select({
        subjectId: quarantinedContent.subjectId,
        uploaderId: quarantinedContent.uploaderId,
        actionId: quarantinedContent.moderationActionId,
        snapshot: quarantinedContent.photosSnapshot,
      })
      .from(quarantinedContent);
    expect(
      records.map(({ snapshot, subjectId, uploaderId }) => ({
        subjectId,
        uploaderId,
        copies: preservedKeysOf(snapshot),
      })),
    ).toStrictEqual([
      {
        subjectId: photoId,
        uploaderId: author,
        copies: { ok: true, keys: [quarantineKeyFor(key)] },
      },
    ]);
    const audit = await auditFor(photoId);
    const quarantines = audit.filter((row) => row.action === "quarantine");
    expect(quarantines).toMatchObject([
      { id: records[0]?.actionId, actorId: "rev", subjectOwnerId: author },
    ]);
    expect(await noticesFor(author)).toStrictEqual([]);
  });

  it("lists the copy of a photo its owner deleted between the copy and the read of its row, and the sweep keeps it", async () => {
    const { author, photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const subject = await openSubject(queueId, await shownRowOf(queueId));
    if (subject === undefined) throw new Error("not open");
    const puts = afterCopy(1, () =>
      deleteEntryPhoto(core(), author, photoId, quiet, noPurge),
    );

    const outcome = await moderateContent(
      core(),
      {
        actorId: "rev",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
        heldTo: subject.heldTo,
      },
      quiet,
    );
    puts.mockRestore();

    expect(outcome).toBe("removed");
    expect(await listedCopies()).toStrictEqual([quarantineKeyFor(key)]);
    // The sweep deletes only copies no record lists.
    expect(await copiesNoRecordLists([quarantineKeyFor(key)])).toStrictEqual(
      [],
    );
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
  });

  it("lists every copy of a kit when its owner deletes one photo between the copies and the read of its rows, and a photo added then with no copy", async () => {
    const { author, entryId, photoId, key } = await postedPhoto();
    const secondId = newUlid();
    const secondKey = entryPhotoKeyFor(author, entryId, secondId);
    await env.MEDIA.put(secondKey, new Uint8Array([4, 5, 6]));
    await core().insert(entryPhotos).values({
      id: secondId,
      entryId,
      photoKey: secondKey,
      position: 1,
      screenStatus: "pass",
    });
    const queueId = await queued("entry", entryId);
    const subject = await openSubject(queueId, await shownRowOf(queueId));
    if (subject === undefined) throw new Error("not open");
    // The second photo goes, and a third arrives, after the copies.
    const thirdId = newUlid();
    const thirdKey = entryPhotoKeyFor(author, entryId, thirdId);
    const puts = afterCopy(2, async () => {
      await deleteEntryPhoto(core(), author, secondId, quiet, noPurge);
      await core().insert(entryPhotos).values({
        id: thirdId,
        entryId,
        photoKey: thirdKey,
        position: 2,
        screenStatus: "pass",
      });
    });

    const outcome = await moderateContent(
      core(),
      {
        actorId: "rev",
        action: "quarantine",
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
        heldTo: subject.heldTo,
      },
      quiet,
    );
    puts.mockRestore();

    expect(outcome).toBe("removed");
    const copies = [quarantineKeyFor(key), quarantineKeyFor(secondKey)];
    const [record] = await core()
      .select({ snapshot: quarantinedContent.photosSnapshot })
      .from(quarantinedContent);
    const snapshot = z
      .array(
        z.object({
          id: z.string().optional(),
          photoKey: z.string(),
          preservedKey: z.string().optional(),
        }),
      )
      .parse(JSON.parse(record?.snapshot ?? "null"));
    expect(
      snapshot.map(({ id, photoKey, preservedKey }) => ({
        id,
        photoKey,
        preservedKey,
      })),
    ).toStrictEqual([
      { id: photoId, photoKey: key, preservedKey: quarantineKeyFor(key) },
      {
        id: undefined,
        photoKey: secondKey,
        preservedKey: quarantineKeyFor(secondKey),
      },
      { id: thirdId, photoKey: thirdKey, preservedKey: undefined },
    ]);
    // The sweep deletes only copies no record lists.
    expect(await copiesNoRecordLists(copies)).toStrictEqual([]);
    const kept = await stored("quarantine/");
    expect(kept.toSorted(byKey)).toStrictEqual(copies.toSorted(byKey));
  });

  it("keeps a copy already at its key, writing nothing over it, and lists it", async () => {
    const { photoId, key } = await postedPhoto();
    const copy = quarantineKeyFor(key);
    // A first attempt's copy, whose batch never landed.
    await env.MEDIA.put(copy, new Uint8Array([9]));
    const puts = vi.spyOn(env.MEDIA, "put");

    const outcome = await moderateContent(
      core(),
      {
        actorId: "rev",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
      },
      quiet,
    );

    expect(outcome).toBe("removed");
    expect(puts.mock.calls.map(([written]) => written)).not.toContain(copy);
    const kept = await env.MEDIA.get(copy);
    expect(new Uint8Array((await kept?.arrayBuffer()) ?? [])).toStrictEqual(
      new Uint8Array([9]),
    );
    expect(await listedCopies()).toStrictEqual([copy]);
  });

  it("records nothing for a refused quarantine whose row another reviewer decided, and keeps its copy", async () => {
    const { photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const shown = await shownRowOf(queueId);
    const deletes = vi.spyOn(env.MEDIA, "delete");

    const outcome = await decideReview(
      firstBatchAfter(() => decided(queueId)),
      "rev",
      { queueId, shown, action: "quarantine", reason: "explicit" },
    );

    expect(outcome).toBe("already_resolved");
    expect(copiesDeleted(deletes)).toStrictEqual([]);
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    expect(await core().select().from(quarantinedContent)).toStrictEqual([]);
    expect(await auditFor(photoId)).toStrictEqual([]);
  });

  it("keeps the copies a landed quarantine lists when another of the subject is refused", async () => {
    const { photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const shown = await shownRowOf(queueId);
    const landing = await openSubject(queueId, shown);
    const refused = await openSubject(queueId, shown);
    if (landing === undefined || refused === undefined) {
      throw new Error("not open");
    }
    const quarantine = {
      actorId: "rev",
      action: "quarantine",
      subjectType: "photo",
      subjectId: photoId,
      reason: "explicit",
    } as const;
    const deletes = vi.spyOn(env.MEDIA, "delete");

    const taking = moderateContent(
      batchWithAfter(refused.heldTo.statement, () =>
        moderateContent(
          core(),
          { ...quarantine, heldTo: landing.heldTo },
          quiet,
        ),
      ),
      { ...quarantine, heldTo: refused.heldTo },
      quiet,
    );

    await expect(taking).rejects.toThrow(
      /NOT NULL[\s\S]*review_queue\.status/u,
    );
    expect(copiesDeleted(deletes)).toStrictEqual([]);
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    const records = await core()
      .select({ snapshot: quarantinedContent.photosSnapshot })
      .from(quarantinedContent);
    expect(
      records.map(({ snapshot }) => preservedKeysOf(snapshot)),
    ).toStrictEqual([{ ok: true, keys: [quarantineKeyFor(key)] }]);
  });

  it("keeps a quarantine's copy when its batch fails for any other cause", async () => {
    const { photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const subject = await openSubject(queueId, await shownRowOf(queueId));
    const statement = subject?.heldTo.statement;
    if (statement === undefined) throw new Error("not open");
    const report = vi.fn<Report>();

    const taking = moderateContent(
      firstBatchAfter(() => decided(queueId)),
      {
        actorId: "rev",
        action: "quarantine",
        subjectType: "photo",
        subjectId: photoId,
        reason: "explicit",
        heldTo: { statement, refused: () => false },
      },
      report,
    );

    await expect(taking).rejects.toThrow(/NOT NULL/u);
    expect(await stored("quarantine/")).toStrictEqual([quarantineKeyFor(key)]);
    expect(report).not.toHaveBeenCalled();
  });

  it("deletes nothing when a refused takedown is not a quarantine", async () => {
    const { photoId, key } = await postedPhoto();
    const queueId = await queued("photo", photoId);
    const subject = await openSubject(queueId, await shownRowOf(queueId));
    const deletes = vi.spyOn(env.MEDIA, "delete");
    const report = vi.fn<Report>();

    const taking = moderateContent(
      firstBatchAfter(() => decided(queueId)),
      {
        actorId: "rev",
        action: "remove",
        subjectType: "photo",
        subjectId: photoId,
        reason: "home",
        heldTo: subject?.heldTo,
      },
      report,
    );

    await expect(taking).rejects.toThrow(/NOT NULL/u);
    expect(copiesDeleted(deletes)).toStrictEqual([]);
    expect(report).not.toHaveBeenCalled();
    expect(await stored("entries/")).toContain(key);
  });

  it("approves nothing on a row re-opened since the page showed it", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);
    const shown = await shownRowOf(queueId);

    const outcome = await decideReview(core(), "rev", {
      queueId,
      shown: { ...shown, source: "fingerprint" },
      action: "approve",
    });

    expect(outcome).toBe("already_resolved");
    const row = await queueStatus(queueId);
    expect(row?.status).toBe("reviewing");
  });

  it("removes a reported photo for real, and quarantines on request", async () => {
    const first = await postedPhoto();
    const second = await postedPhoto();
    const removalRow = await queued("photo", first.photoId);
    const quarantineId = await queued("photo", second.photoId);

    expect(
      await decideReview(core(), "rev", {
        queueId: removalRow,
        shown: await shownRowOf(removalRow),
        action: "remove",
        reason: "home",
      }),
    ).toBe("resolved");
    expect(
      await decideReview(core(), "rev", {
        queueId: quarantineId,
        shown: await shownRowOf(quarantineId),
        action: "quarantine",
        reason: "explicit",
      }),
    ).toBe("resolved");

    expect(await stored("entries/")).toStrictEqual([]);
    expect(await stored("quarantine/")).toStrictEqual([
      quarantineKeyFor(second.key),
    ]);
    expect(
      await core()
        .select()
        .from(entryPhotos)
        .where(eq(entryPhotos.id, first.photoId)),
    ).toStrictEqual([]);
    expect(await queueStatus(removalRow)).toStrictEqual({
      status: "removed",
      resolvedBy: "rev",
    });
  });

  it("hides a product the old way, and settles a row whose subject is gone", async () => {
    const productId = newUlid();
    const productRow = await queued("product", productId);
    const goneRow = await queued("entry", newUlid());

    expect(
      await decideReview(core(), "rev", {
        queueId: productRow,
        shown: await shownRowOf(productRow),
        action: "remove",
        reason: "spam",
      }),
    ).toBe("resolved");
    expect(
      await decideReview(core(), "rev", {
        queueId: goneRow,
        shown: await shownRowOf(goneRow),
        action: "remove",
        reason: "spam",
      }),
    ).toBe("resolved");
    const settled = await queueStatus(goneRow);
    expect(settled?.status).toBe("removed");
    expect(await queueStatus(productRow)).toStrictEqual({
      status: "removed",
      resolvedBy: "rev",
    });
    expect(
      await core().select().from(products).where(eq(products.id, productId)),
    ).toStrictEqual([]);
  });

  it("takes down a row nobody has claimed yet", async () => {
    const { entryId } = await postedPhoto();
    const queueId = newUlid();
    await core().insert(reviewQueue).values({
      id: queueId,
      subjectType: "entry",
      subjectId: entryId,
      source: "reports",
      status: "pending",
      createdAt: nowSeconds(),
    });

    await decideReview(core(), "rev", {
      queueId,
      shown: await shownRowOf(queueId),
      action: "remove",
      reason: "spam",
    });

    expect(
      await core()
        .select({ id: outfitEntries.id })
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toStrictEqual([]);
  });

  it("never takes down what a reviewer already approved", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);
    await decideReview(core(), "rev", {
      queueId,
      shown: await shownRowOf(queueId),
      action: "approve",
    });

    expect(
      await decideReview(core(), "rev", {
        queueId,
        shown: await shownRowOf(queueId),
        action: "remove",
        reason: "spam",
      }),
    ).toBe("already_resolved");
    expect(
      await core()
        .select({ id: outfitEntries.id })
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toHaveLength(1);
  });

  it("says what a stale tab needs to hear", async () => {
    const { entryId } = await postedPhoto();
    const queueId = await queued("entry", entryId);
    await decideReview(core(), "rev", {
      queueId: queueId,
      shown: await shownRowOf(queueId),
      action: "remove",
      reason: "spam",
    });

    expect(
      await core()
        .select()
        .from(outfitEntries)
        .where(eq(outfitEntries.id, entryId)),
    ).toStrictEqual([]);
    expect(
      await decideReview(core(), "rev", {
        queueId: queueId,
        shown: await shownRowOf(queueId),
        action: "remove",
        reason: "spam",
      }),
    ).toBe("already_resolved");
    expect(
      await decideReview(core(), "rev", {
        queueId: newUlid(),
        shown: anyShownRow,
        action: "quarantine",
        reason: "spam",
      }),
    ).toBe("not_found");
  });
});

describe("bans are audited", () => {
  beforeEach(freshState);

  it("records the ban with its reason, and the lift beside it", async () => {
    const runner = await makeUser();

    await banUser(
      {
        userId: runner,
        reason: "Spam accounts",
        rule: "spam",
        bannedBy: "op",
      },
      noPurge,
    );
    await unbanUser(runner, "op2");

    const audit = await auditFor(runner);
    expect(
      audit.map(({ action, actorId, reason, subjectType, subjectOwnerId }) => ({
        action,
        actorId,
        reason,
        subjectType,
        subjectOwnerId,
      })),
    ).toStrictEqual([
      {
        action: "ban",
        actorId: "op",
        reason: "Spam accounts",
        subjectType: "profile",
        subjectOwnerId: runner,
      },
      {
        action: "unban",
        actorId: "op2",
        reason: "Reopened from the Desk",
        subjectType: "profile",
        subjectOwnerId: runner,
      },
    ]);
  });
});

describe("unbanUserInput and deletionLinkInput", () => {
  const shown = { userId: "u-1", bannedAt: 40 };

  // The schema is built in the test, not while the file is collected (#1844).
  it.each([
    ["unbanUserInput", unbanUserInput],
    ["deletionLinkInput", deletionLinkInput],
  ])("%s takes the account and the closure the page showed", (_, build) => {
    const input = build();
    expect(input.parse(shown)).toEqual({ userId: "u-1", bannedAt: 40 });
    expect(input.safeParse({ ...shown, userId: "" }).success).toBe(false);
    // Bounded, since it is not always a ULID.
    expect(input.safeParse({ ...shown, userId: "x".repeat(65) }).success).toBe(
      false,
    );
    expect(input.safeParse({ ...shown, userId: "x".repeat(64) }).success).toBe(
      true,
    );
    for (const bannedAt of [undefined, -1, 1.5]) {
      expect(
        input.safeParse({ ...shown, bannedAt }).success,
        String(bannedAt),
      ).toBe(false);
    }
    expect(input.safeParse({ ...shown, bannedAt: 0 }).success).toBe(true);
  });
});

describe("runnersFilterInput (D8's search and filter)", () => {
  it("opens on everyone by default", () => {
    expect(runnersFilterInput().parse({}).filter).toBe("all");
  });

  it("takes reported, flagged and closed too", () => {
    expect(runnersFilterInput().parse({ filter: "reported" }).filter).toBe(
      "reported",
    );
    expect(runnersFilterInput().parse({ filter: "flagged" }).filter).toBe(
      "flagged",
    );
    expect(runnersFilterInput().parse({ filter: "closed" }).filter).toBe(
      "closed",
    );
  });

  it("refuses a filter that is not one of the four", () => {
    expect(runnersFilterInput().safeParse({ filter: "banned" }).success).toBe(
      false,
    );
    expect(runnersFilterInput().safeParse({ filter: "" }).success).toBe(false);
  });

  it("trims the query and caps it at 254", () => {
    expect(
      runnersFilterInput().parse({ query: "  ada  ", filter: "all" }).query,
    ).toBe("ada");
    expect(
      runnersFilterInput().safeParse({ query: "x".repeat(255), filter: "all" })
        .success,
    ).toBe(false);
  });
});

/**
The Desk's rename, wired as its server function wires it.
*/
async function rename(
  userId: string,
  typed: string,
  db: ReturnType<typeof core> = core(),
) {
  // The handle the Desk showed: whatever the runner holds as it renders,
  // read past any handle a test hands in.
  const shown = await usernameOf(core(), userId);
  return forceRename(db, {
    userId,
    shown,
    typed,
    reason: "Offensive or sexual",
    recordedAs: renameRecord(db, {
      userId,
      actorId: "op",
      reason: "Offensive or sexual",
    }),
  });
}

async function historyOf(username: string) {
  return core()
    .select({
      userId: usernameHistory.userId,
      lockedAt: usernameHistory.lockedAt,
    })
    .from(usernameHistory)
    .where(eq(usernameHistory.username, username));
}

/**
 * A handle whose first batch (the read that decides) runs and whose second
 * (the write) fails with `message`.
 */
function failingOnWrite(message: string) {
  const real = core();
  const counter = { batches: 0 };
  // The first batch is the read that decides; the second writes.
  const batch: typeof real.batch = async (items) => {
    counter.batches += 1;
    if (counter.batches === 1) return real.batch(items);
    throw new Error(message);
  };
  return new Proxy(real, {
    get(target, property, receiver): unknown {
      return property === "batch"
        ? batch
        : Reflect.get(target, property, receiver);
    },
  });
}

describe("forceRename (round 27 #16), through account's rules", () => {
  beforeEach(freshState);

  it("pads the placeholder to six digits, and draws one at random (SA-L12)", () => {
    expect(placeholderHandle(7)).toBe("runner_000007");
    expect(placeholderHandle(482_105)).toBe("runner_482105");
    expect(placeholderHandle()).toMatch(/^runner_\d{6}$/u);
  });

  it("draws again at the cut-off, so no six digits are likelier than others", () => {
    // 4,294,000,000 is the first draw refused: the largest multiple of a
    // million a 32-bit draw reaches. 4,293,999,999 is the last one kept.
    const draws = [4_294_000_000, 4_294_967_295, 4_293_999_999, 12];
    const random = vi
      .spyOn(globalThis.crypto, "getRandomValues")
      .mockImplementation((array) => {
        if (array instanceof Uint32Array) array.fill(draws.shift() ?? 0);
        return array;
      });
    try {
      expect(placeholderHandle()).toBe("runner_999999");
      expect(placeholderHandle()).toBe("runner_000012");
      expect(draws).toStrictEqual([]);
    } finally {
      random.mockRestore();
    }
  });

  it.each([
    ["runner_000042", true],
    ["runner_4821", true],
    ["runner_7", true],
    ["runner_", false],
    ["runner_12a", false],
    ["xrunner_123", false],
    ["runner_123x", false],
    ["runners_123", false],
  ])("knows %s as the placeholder's shape: %s", (handle, isShape) => {
    expect(isPlaceholderHandle(handle)).toBe(isShape);
  });

  it("swaps the handle, locks the old one, owes a re-pick and records it", async () => {
    const runner = await makeUser({ username: "rudename" });

    const outcome = await rename(runner, "runner_4821");

    expect(outcome).toStrictEqual({ kind: "renamed", username: "runner_4821" });
    expect(await profileOf(runner)).toStrictEqual({
      username: "runner_4821",
      reason: "Offensive or sexual",
    });
    const [retired] = await historyOf("rudename");
    expect(retired?.userId).toBe(runner);
    expect(retired?.lockedAt).toBeTypeOf("number");
    const [audit] = await auditFor(runner);
    expect(audit).toMatchObject({
      action: "rename",
      actorId: "op",
      // A rename acts on the runner's profile, not on any of their posted
      // content — the audit's `subjectType` is what a reviewer later reads
      // to tell those apart.
      subjectType: "profile",
      subjectOwnerId: runner,
      reason: "Offensive or sexual (was @rudename)",
    });
  });

  it("retires the offending handle for everyone, its former holder included", async () => {
    const runner = await makeUser({ username: "rudename" });
    const other = await makeUser({ username: "someone_else" });
    await rename(runner, "runner_0100");

    expect(
      await claimUsername(core(), runner, "rudename", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
    expect(
      await claimUsername(core(), other, "rudename", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
    const renamed = await profileOf(runner);
    expect(renamed?.username).toBe("runner_0100");
    // The lock outlives the runner's later changes of their own.
    expect(
      await claimUsername(
        core(),
        runner,
        "fresh_pick",
        CLEAR,
        purgePublicPages,
      ),
    ).toStrictEqual({
      kind: "claimed",
      username: "fresh_pick",
    });
    expect(
      await claimUsername(core(), runner, "rudename", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
    expect(await historyOf("rudename")).toHaveLength(1);
  });

  it("still lets a runner take back a handle they gave up themselves", async () => {
    const runner = await makeUser({ username: "first" });
    await claimUsername(core(), runner, "second", CLEAR, purgePublicPages);

    expect(
      await claimUsername(core(), runner, "first", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "claimed",
      username: "first",
    });
    expect(await historyOf("first")).toStrictEqual([]);
  });

  it("can hand the runner one of their own unlocked old handles", async () => {
    const runner = await makeUser({ username: "first" });
    await claimUsername(core(), runner, "rudename", CLEAR, purgePublicPages);

    expect(await rename(runner, "first")).toStrictEqual({
      kind: "renamed",
      username: "first",
    });
    expect(await historyOf("first")).toStrictEqual([]);
    const [locked] = await historyOf("rudename");
    expect(locked?.lockedAt).toBeTypeOf("number");
  });

  it("records an action only where its condition holds, every column as given (R-121)", async () => {
    const db = core();
    const record = {
      id: newUlid(),
      actorId: "op",
      action: "quarantine",
      subjectType: "photo",
      subjectId: newUlid(),
      subjectOwnerId: "owner",
      reason: "Held",
      preservedKey: "quarantine/key",
    } as const;
    await db.batch([
      moderationActionInsertWhere(db, record, sql`1 = 0`),
      moderationActionInsertWhere(
        db,
        { ...record, id: undefined, subjectId: `${record.subjectId}-kept` },
        sql`1 = 1`,
      ),
    ]);

    expect(await auditFor(record.subjectId)).toStrictEqual([]);
    const [kept] = await auditFor(`${record.subjectId}-kept`);
    expect(kept).toMatchObject({
      actorId: "op",
      action: "quarantine",
      subjectType: "photo",
      subjectOwnerId: "owner",
      reason: "Held",
      preservedKey: "quarantine/key",
    });
    expect(kept?.id).toMatch(/^[0-9A-Z]{26}$/u);
    expect(kept?.createdAt).toBeTypeOf("number");
  });

  it.each([
    ["the profile is gone", "gone"],
    ["the profile holds no handle", "unnamed"],
  ] as const)(
    "answers not_found when %s by the time it looks",
    async (_, after) => {
      const runner = await makeUser({ username: "rudename" });
      const real = core();
      const counter = { batches: 0 };
      // The account's purge, or a handle cleared, lands between the rename's
      // write and its read.
      const batch: typeof real.batch = async (items) => {
        counter.batches += 1;
        const results = await real.batch(items);
        if (counter.batches === 2) {
          const whose = eq(userProfiles.userId, runner);
          await (after === "gone"
            ? real.delete(userProfiles).where(whose)
            : real
                .update(userProfiles)
                .set({ username: sql`NULL` })
                .where(whose));
        }
        return results;
      };
      const purged = new Proxy(real, {
        get(target, property, receiver): unknown {
          return property === "batch"
            ? batch
            : Reflect.get(target, property, receiver);
        },
      });

      expect(await rename(runner, "runner_0002", purged)).toStrictEqual({
        kind: "not_found",
      });
    },
  );

  it("lets a rename that lost a race write nothing, and say so rather than renamed (R-121)", async () => {
    const runner = await makeUser({ username: "first" });
    await claimUsername(core(), runner, "rudename", CLEAR, purgePublicPages);
    // Both moderators read "rudename". The other's rename lands between
    // this one's read and its write.
    const real = core();
    const counter = { batches: 0 };
    const batch: typeof real.batch = async (items) => {
      counter.batches += 1;
      if (counter.batches === 2) await rename(runner, "runner_0001");
      return real.batch(items);
    };
    const raced = new Proxy(real, {
      get(target, property, receiver): unknown {
        return property === "batch"
          ? batch
          : Reflect.get(target, property, receiver);
      },
    });

    // This one would have handed back the runner's own old "first".
    // It names the handle it lost to (round 38 #60).
    expect(await rename(runner, "first", raced)).toStrictEqual({
      kind: "moved",
      username: "runner_0001",
    });

    const profile = await profileOf(runner);
    expect(profile?.username).toBe("runner_0001");
    const [locked] = await historyOf("rudename");
    expect(locked).toMatchObject({ userId: runner });
    expect(locked?.lockedAt).toBeTypeOf("number");
    expect(await historyOf("rudename")).toHaveLength(1);
    // The winner's placeholder was not retired, and "first" not taken back.
    expect(await historyOf("runner_0001")).toStrictEqual([]);
    const [kept] = await historyOf("first");
    expect(kept?.userId).toBe(runner);
    expect(kept?.lockedAt).toBeNull();
    // One rename happened, so one is recorded.
    expect(await auditFor(runner)).toHaveLength(1);
  });

  it("locks a handle already in the history rather than failing on it", async () => {
    const runner = await makeUser({ username: "rudename" });
    // A history row for the current handle is not a state a claim leaves,
    // but a lock must still land on it.
    await core().insert(usernameHistory).values({
      username: "rudename",
      userId: runner,
      retiredAt: 1,
    });

    expect(await rename(runner, "runner_0200")).toMatchObject({
      kind: "renamed",
    });
    const [row] = await historyOf("rudename");
    expect(row?.lockedAt).toBeTypeOf("number");
  });

  it("refuses a handle someone gave up, holds, or that is reserved or malformed, and writes nothing", async () => {
    const runner = await makeUser({ username: "rudename" });
    await core().insert(usernameHistory).values({
      username: "runner_0001",
      userId: "someone",
      retiredAt: 1,
    });
    await makeUser({ username: "runner_0002" });

    for (const typed of [
      "runner_0001",
      "runner_0002",
      "dialed_team",
      "Not A Handle!",
      "rudename",
    ]) {
      expect(await rename(runner, typed)).toStrictEqual({ kind: "taken" });
    }
    const unchanged = await profileOf(runner);
    expect(unchanged?.username).toBe("rudename");
    expect(unchanged?.reason ?? undefined).toBeUndefined();
    expect(await auditFor(runner)).toStrictEqual([]);
    expect(await historyOf("rudename")).toStrictEqual([]);
  });

  it("answers taken when the handle index refuses a race, and lets anything else through", async () => {
    const runner = await makeUser({ username: "rudename" });

    expect(
      await rename(
        runner,
        "runner_0003",
        failingOnWrite("UNIQUE constraint failed: user_profiles.username"),
      ),
    ).toStrictEqual({ kind: "taken" });
    await expect(
      rename(runner, "runner_0003", failingOnWrite("D1 is down")),
    ).rejects.toThrow("D1 is down");
  });

  it("answers not found for a runner with no handle", async () => {
    expect(await rename("nobody", "runner_0004")).toStrictEqual({
      kind: "not_found",
    });
  });

  it("renames nothing on a late duplicate from a page that showed no handle, once the runner has picked one (#1406)", async () => {
    const runner = await makeUser({ username: "picked_since" });
    const db = core();

    const late = await forceRename(db, {
      userId: runner,
      shown: undefined,
      typed: "runner_0005",
      reason: "Offensive or sexual",
      recordedAs: renameRecord(db, {
        userId: runner,
        actorId: "op",
        reason: "Offensive or sexual",
      }),
    });

    expect(late).toStrictEqual({ kind: "moved", username: "picked_since" });
    const profile = await profileOf(runner);
    expect(profile?.username).toBe("picked_since");
    expect(await historyOf("picked_since")).toStrictEqual([]);
    expect(await auditFor(runner)).toStrictEqual([]);
  });

  it("renames nothing on a late duplicate from a page that showed another handle than the runner holds now", async () => {
    const runner = await makeUser({ username: "holds_now" });
    const db = core();

    const late = await forceRename(db, {
      userId: runner,
      shown: "showed_then",
      typed: "runner_0006",
      reason: "Offensive or sexual",
      recordedAs: renameRecord(db, {
        userId: runner,
        actorId: "op",
        reason: "Offensive or sexual",
      }),
    });

    expect(late).toStrictEqual({ kind: "moved", username: "holds_now" });
    const profile = await profileOf(runner);
    expect(profile?.username).toBe("holds_now");
    expect(await historyOf("holds_now")).toStrictEqual([]);
    expect(await historyOf("runner_0006")).toStrictEqual([]);
    expect(await auditFor(runner)).toStrictEqual([]);
  });
});

describe("deskRunners, D8 (round 27 #22)", () => {
  beforeEach(freshState);

  beforeEach(async () => {
    await core().delete(user);
  });

  it("lists every account newest first, with runs, profile reports and state", async () => {
    const older = await account("Ada@Example.com", "ada", 1000);
    const newer = await account("bo@example.com", "bo_runs", 2000);
    await makeRun({ userId: older });
    await makeRun({ userId: older });
    await core()
      .insert(reports)
      .values([
        {
          id: newUlid(),
          reporterId: newer,
          subjectType: "profile",
          subjectId: older,
          reason: "harassment",
          createdAt: 1,
        },
        {
          id: newUlid(),
          reporterId: newer,
          subjectType: "entry",
          subjectId: older,
          reason: "spam",
          createdAt: 1,
        },
      ]);
    await banUser(
      {
        userId: newer,
        reason: "Spam",
        rule: "spam",
        bannedBy: "op",
      },
      noPurge,
    );

    const listed = await deskList({ filter: "all" });
    const [stored] = await core()
      .select({ bannedAt: userProfiles.bannedAt })
      .from(userProfiles)
      .where(eq(userProfiles.userId, newer));

    expect(listed).toStrictEqual([
      {
        userId: newer,
        username: "bo_runs",
        email: "bo@example.com",
        joinedAt: 2000,
        runs: 0,
        reports: 0,
        state: "CLOSED",
        deletion: undefined,
        banReason: "Spam",
        bannedAt: stored?.bannedAt,
        maskedEmail: maskedAddress("bo@example.com"),
        deletionLink: undefined,
        flaggedAt: undefined,
      },
      {
        userId: older,
        username: "ada",
        email: "Ada@Example.com",
        joinedAt: 1000,
        runs: 2,
        reports: 1,
        state: "ACTIVE",
        deletion: undefined,
        banReason: undefined,
        bannedAt: undefined,
        maskedEmail: maskedAddress("Ada@Example.com"),
        deletionLink: undefined,
        flaggedAt: undefined,
      },
    ]);
    expect(await accountCount(core())).toBe(2);
    expect(await idsFor({ filter: "reported" })).toStrictEqual([older]);
    expect(await idsFor({ filter: "closed" })).toStrictEqual([newer]);
  });

  it("counts each filter by the filter's own condition, as its list does (round 28 #8)", async () => {
    const ada = await account("ada@example.com", "ada", 1000);
    const bo = await account("bo@example.com", "bo_runs", 2000);
    const cy = await account("cy@example.com", "cy", 3000);
    await core()
      .insert(reports)
      .values(
        [ada, cy].map((subjectId) => ({
          id: newUlid(),
          reporterId: bo,
          subjectType: "profile" as const,
          subjectId,
          reason: "harassment" as const,
          createdAt: 1,
        })),
      );
    await banUser(
      { userId: bo, reason: "Spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );

    const counts = await runnerCounts(async (only) =>
      accountCount(core(), only),
    );

    expect(counts).toStrictEqual({
      all: 3,
      reported: 2,
      closed: 1,
      flagged: 0,
    });
    for (const filter of ["all", "reported", "closed", "flagged"] as const) {
      const ids = await idsFor({ filter });
      expect(ids).toHaveLength(counts[filter]);
    }
  });

  it("searches a handle or an email by prefix, any case, with or without the @", async () => {
    const ada = await account("ada@example.com", "ada", 1000);
    const bo = await account("bo@example.com", "bo_runs", 2000);

    expect(await idsFor({ query: "@AD", filter: "all" })).toStrictEqual([ada]);
    expect(await idsFor({ query: "BO@", filter: "all" })).toStrictEqual([bo]);
    expect(await idsFor({ query: "", filter: "all" })).toStrictEqual([bo, ada]);
    // A typed wildcard is a character, not a pattern.
    expect(await idsFor({ query: "bo%", filter: "all" })).toStrictEqual([]);
    expect(await idsFor({ query: "_", filter: "all" })).toStrictEqual([]);
  });

  it("reads a page of 100", () => {
    expect(ACCOUNTS_PAGE).toBe(100);
  });

  it("matches a long address by prefix, past LIKE's 50-byte pattern limit (#1524)", async () => {
    // D1 refuses a LIKE pattern over 50 bytes and the local D1 does not,
    // so what this pins is that a long query still matches by prefix,
    // whole or in part, any case; the match is by position now.
    const address = `${"long.name".repeat(6)}@example.com`;
    const owner = await account(address, "long_name", 1000);
    await account("other@example.com", "other", 2000);

    expect(
      await idsFor({ query: address.slice(0, 60), filter: "all" }),
    ).toStrictEqual([owner]);
    expect(
      await idsFor({ query: address.toUpperCase(), filter: "all" }),
    ).toStrictEqual([owner]);
    expect(await idsFor({ query: `${address}x`, filter: "all" })).toStrictEqual(
      [],
    );
    expect(
      await idsFor({ query: "x".repeat(254), filter: "all" }),
    ).toStrictEqual([]);
  });

  it("only strips a leading @, never one buried in the middle", async () => {
    await account("bo@example.com", "bo_runs", 2000);

    // Stripping the "@" wherever it falls would turn this into "bo_runs"
    // and find the row below by accident; only a leading "@" is the
    // "I typed a handle" marker the search box is for.
    expect(await idsFor({ query: "b@o_runs", filter: "all" })).toStrictEqual(
      [],
    );
  });

  it("treats a query key present but undefined the same as no search", async () => {
    const ada = await account("ada@example.com", "ada", 1000);
    const bo = await account("bo@example.com", "bo_runs", 2000);

    expect(await idsFor({ query: undefined, filter: "all" })).toStrictEqual([
      bo,
      ada,
    ]);
  });

  it("reads an account with no profile row as active, with no handle", async () => {
    const bare = newUlid();
    await core()
      .insert(user)
      .values({
        id: bare,
        name: "bare",
        email: "bare@example.com",
        emailVerified: true,
        createdAt: new Date(3000 * 1000),
        updatedAt: new Date(3000 * 1000),
      });

    expect(await deskList({ filter: "all" })).toStrictEqual([
      {
        userId: bare,
        username: undefined,
        email: "bare@example.com",
        joinedAt: 3000,
        runs: 0,
        reports: 0,
        state: "ACTIVE",
        deletion: undefined,
        banReason: undefined,
        bannedAt: undefined,
        maskedEmail: maskedAddress("bare@example.com"),
        deletionLink: undefined,
        flaggedAt: undefined,
      },
    ]);
  });

  it("adds nothing, and reads nothing, for no accounts", async () => {
    expect(
      await deskRunners(core(), [], async (chunk) =>
        deletionLinksOf(core(), chunk),
      ),
    ).toStrictEqual([]);
  });

  it("stops at a page", async () => {
    for (let index = 0; index < ACCOUNTS_PAGE + 1; index += 1) {
      await account(
        `r${String(index)}@example.com`,
        `r${String(index)}`,
        index,
      );
    }
    expect(await deskList({ filter: "all" })).toHaveLength(ACCOUNTS_PAGE);
  });
});

describe("the reviewer's row read is shared (runs untouched)", () => {
  it("keeps runs out of a moderation", async () => {
    // A guard for the entry path: removing an entry never deletes its run.
    await freshState();
    const { author, entryId } = await postedPhoto();
    await moderateContent(
      core(),
      {
        actorId: "m",
        action: "remove",
        subjectType: "entry",
        subjectId: entryId,
        reason: "spam",
      },
      quiet,
    );
    expect(
      await core().select().from(runs).where(eq(runs.userId, author)),
    ).toHaveLength(1);
  });
});
