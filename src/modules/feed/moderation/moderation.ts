/**
 * A moderator's Remove, a suspected-CSAM quarantine and a copyright
 * takedown (task 128 · SAF-5, SAF-6), and the notice a Remove or takedown
 * owes its author (SAF-8): the bell row and the email, in one batch.
 *
 * **Removal deletes.** It used to set `moderation_status = 'removed'` and
 * leave the bytes where they were (audit 0.9). It now goes through the
 * same statements and the same outbox path a runner's own delete does
 * (`retract.ts`): every row in one `db.batch()` with the audit row, the
 * notice and an outbox debt owing R2 a reconcile, then the fast path.
 *
 * **A copyright takedown hides instead** (D-130, design 149): the rows
 * and bytes stay, a `copyright_holds` row is written with the hide, and
 * the author is told exactly as before. `sweepCopyrightHolds` puts it
 * back after a counter-notice, or deletes it here 30 days on, with the
 * statements a Remove uses.
 *
 * **Held material is never deleted early** (owner, 2026-11-21): a Remove
 * or a removal request's takedown of a subject a live copyright or
 * litigation hold keeps records a held take-down instead
 * (`takenDownWrite`), so no hold's end can restore it, and leaves the
 * bytes as the hold keeps them.
 * The sweep deletes it once no live hold keeps it (`sweepCopyrightHolds`).
 * Whether a hold keeps it is asked again as the delete's batch runs
 * (#1205): a hold that opened since the read refuses the delete, and the
 * take-down is planned again and recorded as held.
 *
 * **Quarantine is silent and keeps everything** (decision D-70). Before
 * the batch, each photo's bytes are copied to `quarantine/…`
 * (`quarantineKeyFor`), outside the `entries/` prefix a runner's photo
 * route serves, and the rows about to be deleted are read. The batch then
 * deletes as a Remove does — which hides the content from every read at
 * once — and writes those rows, the uploader and the copies' keys to
 * `quarantined_content`, a locked table only an admin reads, kept a year
 * for the owner's report to NCMEC. **Nothing tells the uploader**: no bell
 * row, no email. The copy goes first because a failed copy must stop the
 * delete — losing the evidence is the one outcome worse than a retry. A
 * photo `MEDIA` no longer has is copied from the photo backup instead
 * (`preserveObject`). Once the record has landed, the backup's copies of
 * what it took are deleted (`dropFromBackup`), and the daily backup makes
 * none while the record lasts.
 *
 * **It lives in feed, not safety**, because the arrow runs feed → safety
 * (`docs/architecture.md`): the deletion statements are feed's, and safety
 * imports nothing from feed.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle } from "drizzle-orm/d1";

import {
  copyrightHolds,
  entryPhotos,
  entryTags,
  outfitEntries,
  outfitEntryItems,
  photoScreenings,
} from "../../../db/schema-core";
import { primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import {
  entryPhotoKeyFor,
  entryPhotoPrefix,
  quarantineKeyFor,
} from "../../../lib/entry-photo-key";
import { kitCacheTags, type PurgeTags } from "../../../lib/cache-tags";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { guarded } from "../../../lib/sql/batch-guard";
import { emailDebt } from "../../email";
import { notificationInsert } from "../../notifications";
import { keyRow, keyedTarget } from "../../ops/create-keys";
import { oweOutbox } from "../../ops/outbox";
import { purgePublicPages } from "../../ops/public-web";
import { captureException } from "../../ops/sentry";
import { type ReviewActionValues } from "../../safety";
import { photoReporterNotices, reporterNotices } from "../../safety/notices";
import {
  openSubject,
  keptFingerprints,
  resolveReview,
  wasFlaggedAutomatically,
  type ResolveOutcome,
} from "../../safety/review";
import {
  isRecordedAs,
  moderationActionInsert,
  isCopyrightTakedown,
  removalNotice,
  removalRuleOf,
  removalStatements,
  wasModerated,
  type RemovalReason,
} from "../../safety/rules";
import {
  claimPurgeAfterCase,
  failsWhileHeld,
  isHeldRefusal,
  keptByAnotherHold,
  LIVE_HOLD,
  purgedWrite,
  restoreDueHolds,
  sweepClaims,
  takeDownHoldOf,
  quarantineInsert,
  uploaderContextOf,
  type CaseOverOutcome,
  type ClaimedPurge,
} from "../../safety/takedowns";

import {
  dropFromBackup,
  moderateGarmentPhoto,
  passedOn,
  type QuarantineLanding,
  preserveObject,
  type HeldTo,
} from "./garment-moderation";
import { clearMissingPhoto } from "./missing-photo";

import {
  commit,
  entryStatements,
  mediaDebts,
  owned,
  photoDeletion,
  type Report,
  type Statements,
} from "../entries";
import { runDayOf } from "./run-day";
import { Uncounted } from "../../ops/limits";

/**
 * The handle every writer here shares: drizzle's own default schema type,
 * which is what `notificationInsert` takes.
 */
type Db = ReturnType<typeof drizzle<Record<string, never>>>;

export type ModeratedSubjectType = "entry" | "photo";

export interface ModerateInput {
  actorId: string;
  action: "remove" | "quarantine" | "takedown";
  subjectType: ModeratedSubjectType;
  subjectId: string;
  reason: RemovalReason;
  /**
   * A takedown's notice — who sent it and its reference — recorded on the
   * audit row after the reason. The runner is told the reason only.
   */
  notice?: string | undefined;
  /**
   * A statement that fails the takedown's whole batch unless what the
   * decision answers is still so as it lands: a Review row still open as
   * the page showed it (`openSubject`'s `heldTo`). Ahead of every write
   * but the audit row's, which the failed batch takes back with them.
   * `refused` says whether an error is that failure.
   */
  heldTo?: HeldTo | undefined;
  /**
   * The audit row's id, when the press drew it: a form's key (law 8b), so
   * a repeat of the press finds the record it made and takes nothing down
   * again. Minted here otherwise.
   */
  actionId?: string | undefined;
}

/**
 * `already_removed`: the subject is gone and the Desk took it down before,
 * or this press's own take-down is on record (`wasAnswered`) — a repeat,
 * answered without writing anything.
 */
export type ModerateOutcome = "removed" | "already_removed" | "not_found";

/**
What is being taken down: whose it is, which entry, and which objects.
*/
interface Target {
  ownerId: string;
  entryId: string;
  /**
  The entry's run, which the audit row keeps for the author's band (R-140).
  */
  runId: string;
  photoKeys: readonly string[];
}

async function targetOf(
  db: Db,
  subjectType: ModeratedSubjectType,
  subjectId: string,
): Promise<Target | undefined> {
  // One read for both: an entry with every photo on it, or the one photo
  // with its entry. Either way the rows share an owner and an entry.
  const rows = await db
    .select(targetColumns)
    .from(outfitEntries)
    .leftJoin(entryPhotos, eq(entryPhotos.entryId, outfitEntries.id))
    .where(eq(subjectColumn[subjectType], subjectId));
  const [first] = rows;
  if (first === undefined) return undefined;
  return {
    ownerId: first.ownerId,
    entryId: first.entryId,
    runId: first.runId,
    photoKeys: rows.flatMap((row) => row.photoKey ?? []),
  };
}

/**
What `targetOf` reads for each row.
*/
const targetColumns = {
  ownerId: outfitEntries.userId,
  entryId: outfitEntries.id,
  runId: outfitEntries.runId,
  photoKey: entryPhotos.photoKey,
};

/**
Which id a subject is named by.
*/
const subjectColumn = {
  entry: outfitEntries.id,
  photo: entryPhotos.id,
} as const;

/**
 * Copies each photo's bytes under the quarantine prefix, and says, by the
 * photo's key, where each went and when R2 says it was uploaded. A photo
 * whose object is already gone has nothing to copy and no entry here.
 */
async function copyBytes(photoKeys: readonly string[]) {
  // A photo with no object maps to nothing, which its snapshot's spread
  // reads the same as no entry at all.
  const copies = new Map<string, Awaited<ReturnType<typeof preserveObject>>>();
  for (const photoKey of photoKeys) {
    copies.set(photoKey, await preserveObject(photoKey));
  }
  return copies;
}

/**
 * The rows a quarantine is about to delete, as they stand: the entry, its
 * items and tags, and the photos in scope — one batch of reads.
 */
/**
The subject's photos: the one photo, or every photo on the entry.
*/
function photosInScope(input: ModerateInput, target: Target) {
  return input.subjectType === "photo"
    ? eq(entryPhotos.id, input.subjectId)
    : eq(entryPhotos.entryId, target.entryId);
}

/**
 * What a Remove or takedown for `intimate` keeps of its photos (D-147,
 * design 152): their fingerprints, so a re-upload is caught. A quarantine
 * keeps its own snapshot (D-70), and a copyright hold keeps the photos.
 */
function fingerprintWrites(
  db: Db,
  input: ModerateInput,
  target: Target,
  actionId: string,
) {
  return input.action === "quarantine"
    ? []
    : keptFingerprints(
        db,
        input.reason,
        photosInScope(input, target),
        actionId,
      );
}

async function rowsOf(db: Db, target: Target, input: ModerateInput) {
  const scope = photosInScope(input, target);
  // What the screener said of them, which the delete takes with the
  // photos (design 157): kept in the record instead.
  const photoIds = db
    .select({ id: entryPhotos.id })
    .from(entryPhotos)
    .where(scope);
  const theirScreenings = and(
    eq(photoScreenings.photoScope, "entry"),
    inArray(photoScreenings.photoId, photoIds),
  );
  const [entry, items, tags, photos, screenings] = await db.batch([
    db.select().from(outfitEntries).where(eq(outfitEntries.id, target.entryId)),
    db
      .select()
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, target.entryId)),
    db.select().from(entryTags).where(eq(entryTags.entryId, target.entryId)),
    db.select().from(entryPhotos).where(scope),
    db.select().from(photoScreenings).where(theirScreenings),
  ]);
  return { entry: { entry, items, tags, screenings }, photos };
}

/**
 * The record's photos: every photo copied, in the order copied, each with
 * its row as read after the copy laid over it, and then any row read that
 * was not copied. A photo whose row was gone by the read is listed by its
 * key and its copy, so every copy is listed by the record that made it.
 */
function photosSnapshotOf(
  copyOf: Awaited<ReturnType<typeof copyBytes>>,
  photos: readonly (typeof entryPhotos.$inferSelect)[],
) {
  const rowOf = new Map(photos.map((photo) => [photo.photoKey, photo]));
  const copied = Array.from(copyOf, ([photoKey, copy]) => ({
    photoKey,
    ...rowOf.get(photoKey),
    ...copy,
  }));
  const uncopied = photos.filter((photo) => !copyOf.has(photo.photoKey));
  return [...copied, ...uncopied];
}

/**
 * Everything a quarantine keeps, ready for the batch: the bytes are copied
 * now, and the rows are read now, so the statement that preserves them
 * lands with the deletes.
 */
async function preservation(
  db: Db,
  target: Target,
  input: ModerateInput,
  actionId: string,
): Promise<{
  scope: string;
  preservedKey: string;
  record: BatchItem<"sqlite">;
}> {
  const copyOf = await copyBytes(target.photoKeys);
  const rows = await rowsOf(db, target, input);
  const photos = photosSnapshotOf(copyOf, rows.photos);
  // What it took: the photo's key, or the prefix of every photo on the kit.
  const scope =
    input.subjectType === "photo"
      ? entryPhotoKeyFor(target.ownerId, target.entryId, input.subjectId)
      : entryPhotoPrefix(target.ownerId, target.entryId);
  return {
    scope,
    preservedKey: quarantineKeyFor(scope),
    record: quarantineInsert(db, {
      moderationActionId: actionId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      uploaderId: target.ownerId,
      entryId: target.entryId,
      entrySnapshot: JSON.stringify(rows.entry),
      photosSnapshot: JSON.stringify(photos),
      uploaderSnapshot: await uploaderContextOf(db, target.ownerId),
      quarantinedAt: nowSeconds(),
    }),
  };
}

/**
 * How a take-down goes: its statements for the batch, given the audit
 * row's id, and whether the bytes stay.
 */
interface TakeDownPlan {
  readonly keepsBytes: boolean;
  readonly statements: (actionId: string) => Statements;
}

/**
 * How a take-down goes, from what the holds say (`takeDownHoldOf`): a
 * copyright takedown hides, a take-down of material a live hold keeps
 * records a held take-down, and everything else deletes, a quarantine
 * included — a Remove's delete refused by a hold that opens before it
 * lands (#1205).
 */
async function takeDownPlanOf(
  db: Db,
  input: ModerateInput,
  target: Target,
): Promise<TakeDownPlan> {
  const hold = await takeDownHoldOf(db, input, target);
  switch (hold.kind) {
    case "none": {
      return {
        keepsBytes: false,
        // Where in the batch does not matter: a refusal fails all of it.
        statements: () => [
          ...stillThere(db, input),
          ...deletions(db, input, target),
          ...hold.whileNotKept,
        ],
      };
    }
    case "keep": {
      return { keepsBytes: true, statements: hold.statements };
    }
  }
}

/**
 * A write that changes nothing, guarded: the subject's row as the batch
 * runs, ahead of its delete. One taken since the plan's read (by a second
 * Remove that read it too) fails the batch, which records nothing, and
 * the press answers `already_removed`.
 */
function stillThere(
  db: Db,
  input: Pick<ModerateInput, "subjectType" | "subjectId">,
) {
  const touch =
    input.subjectType === "photo"
      ? db
          .update(entryPhotos)
          .set({ id: sql`${entryPhotos.id}` })
          .where(eq(entryPhotos.id, input.subjectId))
      : db
          .update(outfitEntries)
          .set({ id: sql`${outfitEntries.id}` })
          .where(eq(outfitEntries.id, input.subjectId));
  return guarded(db, touch, "subject-there");
}

/**
 * The row statements for the subject: the photo and its open review, or
 * the entry and everything hung on it — settled by the moderator.
 */
function deletions(
  db: Db,
  input: Pick<ModerateInput, "actorId" | "subjectType" | "subjectId">,
  target: Pick<Target, "ownerId">,
): Statements {
  return input.subjectType === "photo"
    ? photoDeletion(db, input.subjectId, input.actorId)
    : entryStatements(
        db,
        target.ownerId,
        owned(db, outfitEntries, target.ownerId, [input.subjectId]),
        input.actorId,
      );
}

/**
 * What a Remove or takedown tells its author: the bell row and the email,
 * both in the batch. The email rides the outbox; its debt is returned so
 * the fast path can settle it after the batch.
 *
 * **One sentence in all three** (round 27 #20, R-140): a copyright
 * takedown's bell row says "We removed this photo after a copyright
 * notice.", as its band does, and its email says the same rather than
 * quoting the moderator's reason. `action` is what decides, with the
 * reason (`isCopyrightTakedown`): a removal request's takedown carries
 * `intimate` and answered no copyright notice.
 *
 * **The email is the full statement of reasons** (C8, D-145): the rule
 * it broke, unless a copyright notice is why, and whether the automatic
 * check flagged it before a person decided. It names the run by its day
 * (round 40 C3).
 */
async function authorNotice(
  db: Db,
  input: ModerateInput,
  action: "remove" | "takedown",
  target: Target,
  report: Report,
) {
  const rule = removalRuleOf(action, input.reason);
  const isFlagged = await wasFlaggedAutomatically(
    db,
    input.subjectType,
    input.subjectId,
  );
  const debt = oweOutbox(
    emailDebt(
      new Uncounted("operator"),
      {
        to: { userId: target.ownerId },
        template: {
          kind: "content_removed",
          subject: input.subjectType,
          reason: removalStatements[input.reason],
          ...(isCopyrightTakedown(action, input.reason) && {
            cause: "copyright_notice" as const,
          }),
          rule,
          flagged: isFlagged,
          runDay: await runDayOf(db, target.runId, report),
        },
      },
      { dedupeKey: `content_removed:${input.subjectType}:${input.subjectId}` },
    ),
  );
  return {
    statement: notificationInsert(db, {
      userId: target.ownerId,
      kind: "content_removed",
      subjectId: input.subjectId,
      body: removalNotice(input.subjectType, action, input.reason),
    }),
    debt,
  };
}

/**
 * What a quarantine writes if its owner's delete refuses its batch
 * (`passedOn`): its audit row and its record. Nothing for a Remove or a
 * takedown.
 */
function landingOf(
  input: ModerateInput,
  target: Target,
  audit: BatchItem<"sqlite">,
  kept: { record: BatchItem<"sqlite"> } | undefined,
): QuarantineLanding | undefined {
  return (
    kept && {
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      ownerId: target.ownerId,
      statements: [audit, kept.record],
    }
  );
}

/**
 * Takes the subject down and records it — one batch, then the bytes. A
 * Remove or takedown tells its author; a quarantine preserves instead,
 * and tells nobody.
 */
export async function moderateContent(
  db: PrimaryCoreDb,
  input: ModerateInput,
  report: Report = captureException,
  purge: PurgeTags = purgePublicPages(new Uncounted("operator")),
): Promise<ModerateOutcome> {
  const isRepeat = await wasAnswered(db, input);
  const target = await targetOf(db, input.subjectType, input.subjectId);
  if (isRepeat) {
    // The first press may have died between its batch and its purge: the
    // purge is idempotent, so a copy runs it again before its answer.
    if (target !== undefined) purgeTakenDown(target, purge);
    return "already_removed";
  }
  if (target === undefined) {
    return (await wasModerated(db, input.subjectType, input.subjectId))
      ? answeredWithoutRecord(db, input)
      : "not_found";
  }
  const plan = await takeDownPlanOf(db, input, target);
  const outcome = await landTakeDown(db, input, target, plan, report, () =>
    keptAfterAll(db, input, target, report),
  );
  purgeTakenDown(target, purge);
  return outcome;
}

/**
 * Whether a press that drew its action's id was answered before (law 8b):
 * that action is on record, as this take-down, or its key is kept as
 * answered with another's (`answeredWithoutRecord`). A repeat is answered
 * from it even after what it took down is back, so a late copy of a
 * takedown whose case was restored opens no second case. Refused when the
 * id recorded something else: the form that sent it is behind.
 */
async function wasAnswered(
  db: PrimaryCoreDb,
  input: ModerateInput,
): Promise<boolean> {
  if (input.actionId === undefined) return false;
  const isSame = await isRecordedAs(db, input.actionId, {
    action: input.action,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    reason: recordedReason(input),
  });
  if (isSame === undefined) return wasKeptAsAnswered(db, input, input.actionId);
  if (!isSame) throw changedSinceLoaded();
  return true;
}

/**
 * Whether the press's key is kept as answered without a record: for this
 * subject, a repeat; for another, a form that is behind, refused.
 */
async function wasKeptAsAnswered(
  db: PrimaryCoreDb,
  input: ModerateInput,
  key: string,
): Promise<boolean> {
  const subjectId = await keyedTarget(db, {
    userId: input.actorId,
    kind: "takedown",
    key,
  });
  if (subjectId === undefined) return false;
  if (subjectId !== input.subjectId) throw changedSinceLoaded();
  return true;
}

/**
 * A press answered `already_removed` because another take-down recorded
 * its subject: it writes no record of its own, so its key is kept, and a
 * copy of it answers the same even once that take-down's case is
 * restored and the subject is back.
 */
async function answeredWithoutRecord(
  db: PrimaryCoreDb,
  input: ModerateInput,
): Promise<ModerateOutcome> {
  if (input.actionId !== undefined) {
    await keyRow(db, {
      userId: input.actorId,
      kind: "takedown",
      key: input.actionId,
      targetId: input.subjectId,
      while: sql`1`,
    });
  }
  return "already_removed";
}

/**
 * The audit row's reason: the rule's statement, then a takedown's notice.
 */
function recordedReason(input: ModerateInput): string {
  const words = removalStatements[input.reason];
  return input.notice === undefined ? words : `${words} — ${input.notice}`;
}

/**
 * A Remove's delete that a hold opened since the plan's read refused
 * (#1205): nothing was written, so the take-down is planned again, finds
 * the hold, and is recorded as held — kept out of sight, with nothing owed
 * for its bytes — or answers `already_removed` when another take-down
 * recorded it first. Once: a second refusal is thrown.
 */
async function keptAfterAll(
  db: PrimaryCoreDb,
  input: ModerateInput,
  target: Target,
  report: Report,
): Promise<ModerateOutcome> {
  const replanned = await takeDownPlanOf(db, input, target);
  return landTakeDown(db, input, target, replanned, report, rethrow);
}

/**
`keptAfterAll`'s answer to a second refusal: the refusal itself.
*/
function rethrow(error: unknown): never {
  throw error;
}

/**
 * One take-down's batch: the audit row, the plan's statements, what a
 * quarantine keeps and what a Remove tells, then the bytes. A hold's
 * refusal of the delete goes to `whenHeld`; a plan's guard that missed
 * answers `already_removed`; any other failure is passed on (`passedOn`).
 */
async function landTakeDown(
  db: PrimaryCoreDb,
  input: ModerateInput,
  target: Target,
  plan: TakeDownPlan,
  report: Report,
  whenHeld: (error: unknown) => Promise<ModerateOutcome>,
): Promise<ModerateOutcome> {
  const actionId = input.actionId ?? newUlid();
  const kept =
    input.action === "quarantine"
      ? await preservation(db, target, input, actionId)
      : undefined;
  const told = await noticesOf(db, input, target, report);
  const audit = moderationActionInsert(db, {
    id: actionId,
    actorId: input.actorId,
    action: input.action,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    subjectOwnerId: target.ownerId,
    reason: recordedReason(input),
    preservedKey: kept?.preservedKey,
    // Read before the delete, in `targetOf`: once the batch lands the
    // entry is gone, and this is how its author's run still finds it.
    runId: target.runId,
  });
  try {
    const landed = await commit(
      db,
      [
        audit,
        ...(input.heldTo === undefined ? [] : [input.heldTo.statement]),
        // Before the delete in `takenDown`, which they read.
        ...fingerprintWrites(db, input, target, actionId),
        ...plan.statements(actionId),
        ...(kept === undefined ? [] : [kept.record]),
        ...(told === undefined ? [] : [told.statement, ...told.reporters]),
      ],
      [
        // A hold keeps the bytes, and with them the photo's fingerprint
        // (C16), until its purge owes them.
        ...(plan.keepsBytes
          ? []
          : mediaDebts(target.ownerId, [target.entryId])),
        ...(told === undefined ? [] : [told.debt]),
      ],
      report,
    );
    // A guard in the plan missed (#1605, #1606): the subject went, or
    // another take-down recorded it, between the read and this batch, so
    // nothing was written.
    if (!landed.ok) return await answeredWithoutRecord(db, input);
  } catch (error: unknown) {
    if (isHeldRefusal(error)) return whenHeld(error);
    // A copy of the press landed between this one's read and its batch,
    // which the id they share then refused.
    if (await wasAnswered(db, input)) return "already_removed";
    await passedOn(
      db,
      error,
      input.heldTo,
      landingOf(input, target, audit, kept),
      report,
    );
  }
  // Here only once the record has landed: a failure passed on threw.
  await dropKeptFromBackup(input, kept, report);
  return "removed";
}

/**
 * What a take-down tells, for its batch. A quarantine tells nobody: not
 * its author, and not whoever reported it (D-70). A Remove or takedown
 * tells both (C8, D-132) — and, for a kit, whoever reported a photo on
 * it, which went with it (R-162).
 */
async function noticesOf(
  db: PrimaryCoreDb,
  input: ModerateInput,
  target: Target,
  report: Report,
) {
  const { action } = input;
  if (action === "quarantine") return;
  return {
    ...(await authorNotice(db, input, action, target, report)),
    reporters: [
      ...(await reporterNotices(
        db,
        input.subjectType,
        input.subjectId,
        "removed",
      )),
      ...(input.subjectType === "entry"
        ? await photoReporterNotices(db, target.entryId)
        : []),
    ],
  };
}

/**
 * A quarantine's record has landed: the photo backup's copies of what it
 * took go now (`dropFromBackup`). Nothing for a Remove or a takedown.
 */
async function dropKeptFromBackup(
  input: Pick<ModerateInput, "subjectType" | "subjectId">,
  kept: { readonly scope: string } | undefined,
  report: Report,
): Promise<void> {
  if (kept === undefined) return;
  const { subjectType, subjectId } = input;
  await dropFromBackup(kept.scope, { subjectType, subjectId }, report);
}

/**
 * Design 163: a kit taken down — removed, quarantined or held — leaves
 * the edge now rather than within the TTL, and so does the kit a photo
 * taken down was on, whose page shows it. The purge deletes the public
 * copies too (D-153, step 8): every copy of a kit taken down, and a photo
 * taken down's own.
 */
function purgeTakenDown(
  target: Pick<Target, "ownerId" | "entryId">,
  purge: PurgeTags,
): void {
  purge(kitCacheTags(target.ownerId, target.entryId));
}

/**
Whether a queue subject is one `moderateContent` takes down.
*/
function isModerated(subject: {
  subjectType: string;
  subjectId: string;
}): subject is { subjectType: ModeratedSubjectType; subjectId: string } {
  return subject.subjectType === "entry" || subject.subjectType === "photo";
}

/**
 * A review queue decision. Approve is safety's; a Remove or quarantine of
 * an entry or a photo is `moderateContent`, which settles the queue row
 * with everything else. A product or a profile keeps safety's own path —
 * a product is hidden, and a person is banned from the Desk.
 */
export async function decideReview(
  db: PrimaryCoreDb,
  reviewerId: string,
  decision: ReviewActionValues,
): Promise<ResolveOutcome> {
  const { queueId, shown } = decision;
  if (decision.action === "approve") {
    return resolveReview(queueId, reviewerId, "approve", shown);
  }
  // A missing file's Clear photo (D-157): no verdict, so not safety's.
  if (decision.action === "clear") {
    return clearMissingPhoto(db, reviewerId, queueId, shown);
  }
  // Only a row still open, and as the page showed it, is acted on; any
  // other is answered by safety's own writer below, which says why.
  const subject = await openSubject(queueId, shown);
  const isTakenDown =
    subject !== undefined &&
    (await wasTakenDown(db, reviewerId, decision, subject));
  // Anything not taken down here — a product, a profile, or an entry or
  // garment photo already gone — is settled by safety's own writer, so
  // the row never stays open on a subject nobody can act on.
  return isTakenDown
    ? "resolved"
    : resolveReview(queueId, reviewerId, decision.action, shown);
}

/**
 * The takedown a decision owes its subject, where feed makes it: a kit, a
 * kit photo or a garment photo's Remove or quarantine (designs 157, 159).
 * Anything else is safety's. Says whether it took the subject down now.
 */
async function wasTakenDown(
  db: PrimaryCoreDb,
  reviewerId: string,
  decision: Exclude<ReviewActionValues, { action: "approve" | "clear" }>,
  subject: NonNullable<Awaited<ReturnType<typeof openSubject>>>,
): Promise<boolean> {
  const takeDown = takeDownOf(db, reviewerId, decision, subject);
  if (takeDown === undefined) return false;
  // Held to the row in the takedown's own batch: a decision or a re-open
  // that lands after the read above takes nothing down, and safety's
  // writer then answers why.
  try {
    return (await takeDown()) === "removed";
  } catch (error: unknown) {
    if (subject.heldTo.refused(error)) return false;
    throw error;
  }
}

/**
 * The takedown itself, for a subject feed takes down: a kit or a kit
 * photo, or a garment's photo. Nothing for anything else.
 */
function takeDownOf(
  db: PrimaryCoreDb,
  reviewerId: string,
  decision: Exclude<ReviewActionValues, { action: "approve" | "clear" }>,
  subject: NonNullable<Awaited<ReturnType<typeof openSubject>>>,
): (() => Promise<string>) | undefined {
  const { heldTo } = subject;
  const { action, reason } = decision;
  if (isModerated(subject)) {
    const { subjectType, subjectId } = subject;
    return () =>
      moderateContent(db, {
        actorId: reviewerId,
        action,
        subjectType,
        subjectId,
        reason,
        heldTo,
      });
  }
  return subject.subjectType === "garment"
    ? () =>
        moderateGarmentPhoto(db, {
          actorId: reviewerId,
          itemId: subject.subjectId,
          action,
          reason,
          heldTo,
        })
    : undefined;
}

/**
 * The copyright holds' daily sweep (D-130, design 149), run by the daily
 * firing (the dispatch's `DailyUpkeep.sweepCopyrightHolds`). Restores first — a hold due both ways is one a
 * counter-notice saved, and the purge's claim skips it — then deletes
 * each hold the purge claimed with the same statements a Remove uses,
 * marking it `purged` in the same batch. A purge whose batch fails stays
 * `purging`, and the next sweep takes it over. Last, it deletes what was
 * taken down while a hold kept it, once no live hold keeps its kit
 * (`deleteTakenDown`); one whose batch fails is listed again tomorrow.
 */
export async function sweepCopyrightHolds(
  db: PrimaryCoreDb = primaryCoreDb(),
  now = nowSeconds(),
  report: Report = captureException,
): Promise<void> {
  await restoreDueHolds(db, now);
  const { purges, takenDown } = await sweepClaims(db, now);
  for (const hold of purges) await didPurgeHeld(db, hold, now, report);
  for (const due of takenDown) await deleteTakenDown(db, due, report);
}

/**
 * A subject taken down under a hold, deleted once no live hold keeps it,
 * with the statements a Remove uses and in the take-down's name. The
 * statements match nothing once it is gone, so a repeat deletes nothing.
 *
 * Held to no live hold on its kit as the batch runs, the condition the
 * sweep's list was read on: a hold opened since refuses the batch, nothing
 * is written, and the subject is listed again once no hold keeps the kit
 * (#1205's guard, on the sweep's delete).
 */
async function deleteTakenDown(
  db: PrimaryCoreDb,
  due: Pick<ModerateInput, "actorId" | "subjectType" | "subjectId"> &
    Pick<Target, "ownerId" | "entryId">,
  report: Report,
): Promise<void> {
  const heldKit = and(
    inArray(copyrightHolds.status, LIVE_HOLD),
    eq(copyrightHolds.entryId, due.entryId),
  );
  try {
    await commit(
      db,
      [failsWhileHeld(db, heldKit), ...deletions(db, due, due)],
      mediaDebts(due.ownerId, [due.entryId]),
      report,
    );
  } catch (error: unknown) {
    if (!isHeldRefusal(error)) throw error;
  }
}

/**
 * A claimed hold deleted with the statements a Remove uses, the R2 debt
 * and `purged` in one batch — the bytes and the photo's fingerprint (C16)
 * go with it. Says whether it did.
 *
 * **A purge waits on the other hold on its kit** (#1604; owner,
 * 2026-12-10): a kit's on a photo's own hold, a photo's on its kit's,
 * while that hold is still `hidden` (`keptByAnotherHold`). The batch is
 * refused (`failsWhileHeld`) and nothing is written; the hold stays
 * `purging`, and the sweep takes it over once the other hold ends.
 */
async function didPurgeHeld(
  db: PrimaryCoreDb,
  hold: ClaimedPurge,
  now: number,
  report: Report,
): Promise<boolean> {
  try {
    await commit(
      db,
      [
        // Where in the batch does not matter: a refusal fails all of it.
        failsWhileHeld(db, keptByAnotherHold(hold)),
        ...deletions(db, hold, hold),
        // batch-unguarded -- the hold was claimed for this purge, so a miss is a
        // takeover that purged it first, and then the deletions before it
        // matched nothing either
        purgedWrite(db, hold.id, now),
      ],
      mediaDebts(hold.ownerId, [hold.entryId]),
      report,
    );
  } catch (error: unknown) {
    if (!isHeldRefusal(error)) throw error;
    return false;
  }
  return true;
}

/**
 * The Desk's "Case over: delete" (D-146): a litigation hold ends with the
 * material deleted now, as its purge would have. The claim is
 * `safety`'s; a delete whose batch fails stays `purging` for the sweep
 * to take over, so a second click answers `gone` and never deletes
 * twice. Material another hold on its kit still keeps is not deleted yet
 * (`didPurgeHeld`): the case is over, and `isWaiting` says the sweep
 * deletes it once that hold ends.
 */
export async function deleteAfterCase(
  db: PrimaryCoreDb,
  actorId: string,
  holdId: string,
  now = nowSeconds(),
  report: Report = captureException,
): Promise<CaseOverOutcome> {
  const claim = await claimPurgeAfterCase(db, actorId, holdId, now);
  if (claim.outcome !== "claimed") return claim;
  const isPurged = await didPurgeHeld(db, claim.hold, now, report);
  return { outcome: "recorded", isWaiting: !isPurged };
}
