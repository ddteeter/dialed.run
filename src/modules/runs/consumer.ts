/**
 * `dialed-imports` queue consumer + its DLQ handler (102 §4, §8). Every
 * queue body is parsed with `importsQueueMessageSchema` (trust boundary),
 * and every message is acked or retried individually so one bad message
 * never blocks the rest of the batch.
 *
 * Idempotency (resilience law 1) lives in the `imports` row's `status`:
 * a redelivered ImportJob for an already-terminal import (`done` / `failed`
 * / `duplicate`) is a silent no-op. Weather attach is dependency-injected
 * (`attachObservation`, `modules/weather`'s own, handed in by the queue
 * entry) so a test can make it fail.
 */
import type { PrimaryCoreDb } from "../../env";
import {
  and,
  eq,
  exists,
  inArray,
  isNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { dlqBatchHandler } from "../ops/gave-up";
import {
  imports,
  processedWebhookEvents,
  runs,
  stravaConnections,
  stravaRevocations,
} from "../../db/schema-core";
import {
  effortFromWatch,
  type ParseTally,
  type RunDraft,
} from "../../lib/contracts";
import { GARMIN_DEVICE_NAME } from "./garmin";
import { didClaim } from "../../lib/sql/claim";
import type { GaveUpWrites } from "../../lib/sql/gave-up";
import { guarded, runGuarded } from "../../lib/sql/batch-guard";
import { rowWhere } from "../../lib/sql/row-where";
import { proseDayLabel } from "../../lib/dates";
import { newUlid, type Ulid } from "../../lib/ids";
import { nowSeconds } from "../../lib/now";
import { firstRowWhere, hasRowWhere } from "../../lib/sql/keyed-read";
import { consumeEach } from "../../lib/sql/queue-batch";
import type { CoreDb } from "./core-db";
import { notificationInsert, notificationRaise } from "../notifications";
import {
  PARSE_FAILURE_MESSAGE,
  RunParseError,
  extensionFromKey,
  sourceFor,
} from "./parsers";
import {
  importsQueueMessageSchema,
  reminderSubject,
  type DeauthorizeJob,
  type ImportJob,
  type ReminderJob,
  type RevokeJob,
} from "./queue-messages";
import type { StravaApi } from "./strava";
import type { ImportExtension } from "./upload-limits";
import { deauthorizeAthlete, type Owe } from "./strava";
import { owedReminderEmail, reminderHistory } from "./strava";
import {
  pairRunWith,
  pairWithReminder,
  unpairedUploadFor,
  unpairedUploadsWhere,
} from "./strava";
import { findDuplicateRun, initialWeatherStatus, storedStart } from "./service";
import { MAX_START_AHEAD_SECONDS } from "./inputs";
import { duplicateRunWhere } from "./overlap";

export interface ConsumerDeps {
  db: PrimaryCoreDb;
  /**
  Narrowed to what the consumer uses, like `stravaApi` below: reading one
  stored file is the whole dependency, and a test can then hand it a stub
  without restating an R2 bucket.
  */
  importBucket: Pick<R2Bucket, "get">;
  captureException: (error: unknown, context: Record<string, string>) => void;
  /**
  `modules/weather`'s `attachObservation`: one attempt at an imported run's
  conditions, made once the import is done. Required, so a queue entry that
  forgets it does not compile — leaving it out once left every imported
  run waiting up to an hour on the retry cron.
  */
  attachObservation: (runId: Ulid) => Promise<unknown>;
  /**
  Present when Strava credentials are configured; the revoke job is a
  no-op without them.
  */
  stravaApi?: Pick<StravaApi, "revoke"> | undefined;
  /**
   * Owes an outbox row in the caller's batch — the deauthorization's email
   * (task 126). ops' `outboxInsert`, handed in by the queue entry, since
   * `ops` imports this module and so cannot be imported by it.
   */
  owe: Owe;
  /**
   * The runner's zone, for the reminder email's day and clock (design
   * 140): onboarding's `runnerTimeZone` (R-152), the app's one answer,
   * handed in by the queue entry — `ops` imports this module and onboarding
   * reaches it through `ops`, so this module cannot import onboarding — and
   * so a test can make it fail. Failing, the email is not owed.
   * Undefined for a runner with no zone known, whose clock is UTC's and
   * says so.
   */
  runnerTimeZone: (userId: string) => Promise<string | undefined>;
  /**
   * Owes a read file's deletion in the caller's batch, and pays it once
   * the batch has landed (D-116): ops' `oweImportFileDeleteInCore`, handed
   * in as `owe` is. The outbox row stays owed if the delete fails, for the
   * drain.
   */
  oweFileDelete: OweFileDelete;
  /**
   * Where each parse's measure goes (#918): `console.log` in the queue
   * entry, so Workers Logs holds it beside the invocation's CPU time.
   */
  logParse: (line: ParseLog) => void;
}

/**
 * One import's parse, measured: what the GPX and TCX caps are sized from
 * (#918). Ids and counts only, never the file or what it says (law 7).
 * `nodes` is how many tags and attributes were read before the parse
 * ended, and is absent for a FIT. A parse that throws is `refused`
 * whatever threw: what it cost is the measure, and Sentry already hears
 * of anything that is not a parse error.
 */
export interface ParseLog {
  readonly event: "import-parse";
  readonly importId: string;
  readonly format: ImportExtension;
  readonly bytes: number;
  readonly nodes: number | undefined;
  readonly outcome: "parsed" | "refused";
}

/**
A read file's deletion: the row for the batch, and the delete that pays it.
*/
export type OweFileDelete = (payload: { userId: string; key: string }) => {
  readonly write: BatchItem<"sqlite">;
  readonly settle: () => Promise<void>;
};

/**
What the dead-letter handler needs: it marks and tells, and never asks for
a run's weather.
*/
type DeadLetterDeps = Omit<
  ConsumerDeps,
  "attachObservation" | "logParse" | "oweFileDelete" | "runnerTimeZone"
>;

/**
 * How many deliveries of one import job may parse its file (SA-M29, owner
 * 2026-11-15: one recovery). A row a delivery finds still `processing`
 * was left by a delivery that ended without a word, because anything
 * thrown puts it back to `pending` (`withPendingOnThrow`): the runtime
 * ended it, for a deploy or for a limit. The next delivery parses it once
 * more; the one after fails it without parsing.
 */
export const MAX_PARSE_DELIVERIES = 2;

/**
 * What a delivery may claim. The first only a `pending` row: one already
 * `processing` is a message still at work. A redelivery may also take
 * back the row its own earlier delivery left, and only that one: a row
 * another message holds is that message's (`heldBy`, so the claim decides
 * it at write time).
 */
async function didClaimImport(
  db: CoreDb,
  job: ImportJob,
  attempts: number,
): Promise<boolean> {
  return await didClaim(
    db,
    imports,
    { id: imports.id, status: imports.status },
    job.importId,
    attempts > 1 ? ["pending", "processing"] : ["pending"],
    { status: "processing", claimedBy: job.claimId ?? sql`NULL` },
    or(eq(imports.status, "pending"), heldBy(job)),
  );
}

/**
 * Whether `job`'s message is the one holding a row (#841), said in SQL so
 * a write decides it when it runs rather than from a read that may be
 * stale. Several messages can carry one import (the upload's, the daily
 * sweep's, the Desk's Retry), each with a `claimId` of its own, and a
 * claim writes the claimant's to `claimed_by`. A message that carries none
 * (one sent before messages did, law 9) writes NULL, so its claim is the
 * absence of one: it holds only a row no `claimId` is on.
 */
function heldBy(job: ImportJob) {
  return job.claimId === undefined
    ? isNull(imports.claimedBy)
    : eq(imports.claimedBy, job.claimId);
}

/**
 * Runs the work a claim authorised, and puts the row back to `pending` if
 * it throws, so `processing` on arrival only ever means a delivery that
 * was ended. Guarded on `processing`: a row the work already concluded
 * keeps its conclusion.
 */
async function withPendingOnThrow(
  db: CoreDb,
  importId: string,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    await db
      .update(imports)
      .set({ status: "pending" })
      .where(and(eq(imports.id, importId), eq(imports.status, "processing")));
    throw error;
  }
}

/**
 * How long a file we could not read is kept after its import failed
 * (owner, 2026-10-04): long enough for the runner to ask about it, and
 * for us to re-parse it after a parser fix. A file that was read goes at
 * once (`fileGoes`, D-116).
 */
const FAILED_IMPORT_FILE_DAYS = 30;

/**
 * A read file's deletion (decision D-116, replacing D-110's "kept as long
 * as the run"). Once the run row holds what was read, the file is only a
 * full GPS track — usually starting at a front door — that nothing reads
 * again. Owed in the batch that concludes the import, so the conclusion
 * never lands without it (law 8c), and paid straight after that batch;
 * if the delete fails, the row is the drain's.
 */
function fileGoes(
  deps: Pick<ConsumerDeps, "oweFileDelete">,
  importRow: { userId: string; r2Key: string },
) {
  return deps.oweFileDelete({ userId: importRow.userId, key: importRow.r2Key });
}

/**
 * Mark the import failed, tell its runner, and owe its file's deletion
 * `FAILED_IMPORT_FILE_DAYS` from now — one batch, so a failure is never
 * recorded without the date its file goes (law 8c: the outbox row is the
 * only thing that will ever remember it). The daily drain deletes it.
 *
 * Only while the row is still `job`'s to fail, as the batch runs (#1327):
 * `pending` or `processing`, under its claim or, while `pending`, under
 * none. The caller decided from a read, and another message for the
 * import (the sweep's, the Desk's Retry) can claim or conclude the row
 * before the batch. Then the guard misses and nothing here lands: that
 * message owns the row now. Run the batch with `runGuarded`.
 *
 * A `pending` row another message claimed last is that message's too
 * (#1607): it is still being redelivered, or is dead-lettered in its own
 * turn. The Desk's Retry writes its new message's claim as it puts the
 * row back (`retryFailedImport`), so a dead letter of the attempt before
 * it, delivered again, leaves the retried row alone.
 */
function failImportWrites(
  deps: Pick<ConsumerDeps, "db" | "owe">,
  importRow: { id: string; userId: string; r2Key: string },
  job: ImportJob,
  reason: string,
) {
  const { db } = deps;
  const unclaimed = and(
    eq(imports.status, "pending"),
    isNull(imports.claimedBy),
  );
  const claimedHere = and(
    inArray(imports.status, ["pending", "processing"]),
    heldBy(job),
  );
  const stillOurs = and(
    eq(imports.id, importRow.id),
    or(unclaimed, claimedHere),
  );
  return [
    ...guarded(
      db,
      db
        .update(imports)
        .set({ status: "failed", failureReason: reason })
        .where(stillOurs),
      "import-failure",
    ),
    // Raised, not inserted (#1198): a Desk Retry that fails again tells
    // its runner again, unread, with this failure's sentence. The guard
    // above decides whether any of this lands, so a redelivered failure
    // raises nothing.
    notificationRaise(db, {
      userId: importRow.userId,
      kind: "import_failed",
      subjectId: importRow.id,
      body: `Your run import didn't work. ${reason}`,
    }),
    deps.owe(
      {
        kind: "import_file_expire",
        payload: { userId: importRow.userId, key: importRow.r2Key },
      },
      nowSeconds() + FAILED_IMPORT_FILE_DAYS * 24 * 60 * 60,
    ),
  ] as const;
}

/**
 * `failImportWrites`, run. A missed guard is not an error: the row went
 * to another message between the read and the batch, and is its to end.
 */
async function failImport(
  deps: Pick<ConsumerDeps, "db" | "owe">,
  importRow: { id: string; userId: string; r2Key: string },
  job: ImportJob,
  reason: string,
): Promise<void> {
  await runGuarded(deps.db, failImportWrites(deps, importRow, job, reason));
}

/**
 * The sentence the runner is shown when an import fails.
 *
 * A `RunParseError`'s message is already that sentence. Anything else (a
 * library's own error, a failed read of the stored file) is the generic
 * one (SA-L17): its message was written for a developer, and the consumer
 * reports it to Sentry instead. Exported so both halves are observable —
 * the same shape as `reasonFrom` in `modules/closet`.
 */
export function importFailureReason(error: unknown): string {
  return error instanceof RunParseError ? error.message : PARSE_FAILURE_MESSAGE;
}

/**
 * A parsed run, refused when it starts more than `MAX_START_AHEAD_SECONDS`
 * past `now`: the bound a manual run has, so a file is held to it too.
 * Refused in its own words (#2293): the file was read, and exporting it
 * again would carry the same date.
 */
export function heldToTheClock(draft: RunDraft, now = nowSeconds()): RunDraft {
  if (draft.startedAt > now + MAX_START_AHEAD_SECONDS) {
    throw new RunParseError("import: the run starts more than a day ahead", {
      problem: "ahead",
    });
  }
  return draft;
}

/**
The import a job points at, or nothing when the row is gone.
*/
function importById(db: CoreDb, importId: string) {
  return firstRowWhere(db, imports, eq(imports.id, importId));
}

async function processImportJob(
  deps: ConsumerDeps,
  job: ImportJob,
  attempts: number,
): Promise<void> {
  const importRow = await importById(deps.db, job.importId);
  if (importRow === undefined) {
    // Nothing to do — the row is gone (shouldn't happen; log and move on).
    deps.captureException(new Error("import row missing for queue job"), {
      importId: job.importId,
    });
    return;
  }
  // One gate, not two. There used to be a terminal-status check here as
  // well, reading `importRow.status` that the select above had already
  // fetched — but the claim's own `WHERE status IN ('pending',
  // 'processing')` refuses exactly the same rows, and it refuses them at
  // write time rather than from a value that may already be stale. A
  // redelivery of completed work claims nothing and stops here.
  //
  // Past the parse limit, only the message holding the row fails it: one
  // another message holds is that message's to conclude, and
  // `failImport`'s guard refuses it.
  if (importRow.status === "processing" && attempts > MAX_PARSE_DELIVERIES) {
    await failImport(deps, importRow, job, DEAD_IMPORT_REASON);
    return;
  }
  const didClaim = await didClaimImport(deps.db, job, attempts);
  if (!didClaim) return; // already concluded, in flight, or lost the race

  await withPendingOnThrow(deps.db, importRow.id, () =>
    parseAndSave(deps, importRow, job),
  );
}

/**
 * One try at the parsed run: saved (and its conditions attempted), or the
 * import ended as a duplicate of a run in the log, either of which settles
 * it; or not settled, when another import of the same activity saved its
 * run between the read and the batch, and the caller tries again.
 */
async function didSettle(
  deps: ConsumerDeps,
  importRow: typeof imports.$inferSelect,
  draft: RunDraft,
): Promise<boolean> {
  const duplicate = await findDuplicateRun(deps.db, importRow.userId, draft);
  if (duplicate !== undefined) {
    // The run is already in the log, so this copy of its file is not
    // needed either.
    const goes = fileGoes(deps, importRow);
    // Held to that run still being there as the batch runs: its runner can
    // delete it after the read, and this file is then the activity's only
    // copy. A miss writes nothing and throws, so the redelivery decides
    // again (law 3).
    const stillThere = deps.db
      .select({ one: sql`1` })
      .from(runs)
      .where(eq(runs.id, duplicate.id));
    const itsImport = eq(imports.id, importRow.id);
    const endIt = deps.db
      .update(imports)
      .set({ status: "duplicate", runId: duplicate.id })
      .where(and(itsImport, exists(stillThere)));
    const ended = await runGuarded(deps.db, [
      ...guarded(deps.db, endIt, "import-duplicate"),
      goes.write,
    ]);
    if (!ended.ok) {
      throw new Error("import: the run it duplicates was deleted meanwhile");
    }
    await goes.settle();
    return true;
  }

  // The run, the import's conclusion, and what follows from the run now
  // being in the log, in one batch (#842, #843): the Strava reminder this
  // file answers, if it had one, is answered (round 25; one upload clears
  // one reminder), the file it was read from is owed its deletion (D-116),
  // and the runner is asked for the kit. The insert is first because the
  // pairing updates the row it writes. Were any of these to land without
  // the others, the redelivery could not put it right: it would find its
  // own run and end a duplicate of it, or find the import `done` and
  // claim nothing.
  const weatherStatus = initialWeatherStatus(draft);
  const runId = newUlid();
  const pairing = pairWithReminder(
    deps.db,
    importRow.userId,
    runId,
    draft.startedAt + draft.durationS,
  );
  const row: typeof runs.$inferInsert = {
    id: runId,
    userId: importRow.userId,
    // Fetched through Garmin's API, and so credited to it (G1); a file the
    // runner uploaded is theirs, whatever wrote it.
    ...(importRow.garminActivityId === null
      ? { source: "file" }
      : { source: "garmin", deviceName: GARMIN_DEVICE_NAME }),
    startedAt: draft.startedAt,
    durationS: draft.durationS,
    distanceM: draft.distanceM,
    ...storedStart(draft),
    indoor: draft.indoor,
    title: draft.title,
    weatherStatus,
    // Absent from the draft is NULL in the row (D-111): indoor, or a file
    // that could not say.
    movingS: draft.movingS,
    elevationGainM: draft.elevationGainM,
    // The watch's rating and the effort it prefills (G5); none when the
    // watch did not ask.
    ...effortFromWatch(draft.rpe),
  };
  // Held to there still being no run in the window as the batch runs, and
  // guarded (#1090): two imports of one activity both read "no run", and
  // the second insert would otherwise log it twice. The losing import
  // writes nothing and is decided again, as the duplicate it now is.
  const inWindow = deps.db
    .select({ one: sql`1` })
    .from(runs)
    .where(duplicateRunWhere(importRow.userId, draft));
  const unique = rowWhere(runs, row, notExists(inWindow));
  const goes = fileGoes(deps, importRow);
  // Read before the batch, which cannot branch: the zone the reminder
  // names the run's day in.
  const zone = await runnerTimeZoneOf(deps, importRow.userId);
  const saved = await runGuarded(deps.db, [
    ...guarded(deps.db, deps.db.insert(runs).select(unique), "import-run"),
    deps.db
      .update(imports)
      .set({ status: "done", runId })
      .where(eq(imports.id, importRow.id)),
    pairing.pairRun,
    pairing.markRead,
    goes.write,
    notificationInsert(deps.db, {
      userId: importRow.userId,
      kind: "kit_reminder",
      subjectId: runId,
      body: kitReminderBody(draft.startedAt, zone),
    }),
  ]);
  if (!saved.ok) return false;
  await goes.settle();
  await attachIfPending(deps, runId, draft);
  return true;
}

/**
 * The stored file parsed, with one `ParseLog` for it whether the parse
 * lands, is refused or throws. A key with no format we read is refused
 * before there is anything to measure.
 */
async function measuredParse(
  deps: ConsumerDeps,
  importRow: typeof imports.$inferSelect,
  object: R2ObjectBody,
): Promise<RunDraft> {
  const format = extensionFromKey(importRow.r2Key);
  const bytes = await object.arrayBuffer();
  const tally: ParseTally = {};
  const log = (outcome: ParseLog["outcome"]): void => {
    deps.logParse({
      event: "import-parse",
      importId: importRow.id,
      format,
      bytes: bytes.byteLength,
      nodes: tally.nodes,
      outcome,
    });
  };
  try {
    const draft = await sourceFor(format).parse(bytes, tally);
    log("parsed");
    return draft;
  } catch (error) {
    log("refused");
    throw error;
  }
}

/**
 * A claimed import: its file read, parsed and saved as a run, or failed
 * with the sentence the runner reads.
 */
async function parseAndSave(
  deps: ConsumerDeps,
  importRow: typeof imports.$inferSelect,
  job: ImportJob,
): Promise<void> {
  const object = await deps.importBucket.get(importRow.r2Key);
  if (object === null) {
    await failImport(deps, importRow, job, PARSE_FAILURE_MESSAGE);
    return;
  }

  let draft;
  try {
    draft = heldToTheClock(await measuredParse(deps, importRow, object));
  } catch (error) {
    if (!(error instanceof RunParseError)) {
      deps.captureException(error, {
        surface: "import-parse",
        importId: importRow.id,
      });
    }
    await failImport(deps, importRow, job, importFailureReason(error));
    return;
  }

  let isSettled = await didSettle(deps, importRow, draft);
  while (!isSettled) isSettled = await didSettle(deps, importRow, draft);
}

/**
 * Last, once the import is done: the conditions are secondary to it, and
 * the upload screen keeps polling while the run's weather is pending. One
 * attempt (law 3); `pending` is the reconciliation marker the hourly
 * retry re-drives if this fails or the Worker dies first (law 8c — the
 * observation lives in the other database).
 */
async function attachIfPending(
  deps: ConsumerDeps,
  runId: Ulid,
  draft: RunDraft,
): Promise<void> {
  if (initialWeatherStatus(draft) !== "pending") return;
  try {
    await deps.attachObservation(runId);
  } catch (error) {
    // Degrade, don't fail (law 5): the import stays done and the run
    // pending, so a redelivery has nothing to redo.
    deps.captureException(error, { runId, surface: "attachObservation" });
  }
}

/**
 * The S1 row a run landing on Strava leaves (round 25, "Strava reminds.
 * You upload."). Timed by when the run landed, which is the row's own
 * time; it names nothing about the run, because we know nothing about it.
 */
const STRAVA_REMINDER_BODY =
  "New run on Strava. Upload its file, then add what you wore.";

/**
 * How many times one delivery decides a reminder before it leaves the
 * job to the queue (#1408). A decision whose claim lost is decided again
 * from what is there now, and a race settles in one or two: the bound
 * only keeps a claim that never lands from deciding it forever, in one
 * Worker, at the database's cost.
 */
const REMINDER_DECISIONS = 3;

/**
 * The work the webhook used to do before it could reply. Doing it here
 * costs nothing extra: the consumer has to be idempotent regardless,
 * because queue delivery is at-least-once.
 */
async function processReminderJob(
  deps: ConsumerDeps,
  job: ReminderJob,
  decisionsLeft = REMINDER_DECISIONS,
): Promise<void> {
  // Resolve the athlete first, then write both rows together.
  //
  // Claim-then-notify was two separate writes with a gap: if the claim
  // landed and the notification did not, the event was permanently marked
  // processed and the reminder was lost — redelivery would hit the claim
  // and return. Batching them closes that, and both writes are safe to
  // repeat anyway (INSERT OR IGNORE on the event key; the notification is
  // UNIQUE on user+kind+subject), which is what makes at-least-once
  // delivery harmless here.
  //
  // A claimed event is done, whatever it did: the claim lands in the same
  // batch as the bell row (and the email it owes) or as the pairing with
  // an upload. Stop before branching — a redelivery after a pairing would
  // otherwise find the run paired, so no longer "unpaired", and write a
  // stale reminder and owe an email for a run already in the log.
  if (await isClaimed(deps.db, job)) return;
  // Undecided after every decision this delivery had: the queue is the
  // retry (law 3), and the redelivery decides it afresh.
  if (decisionsLeft === 0) {
    throw new Error(
      `strava_reminder: no claim landed in ${String(REMINDER_DECISIONS)} decisions`,
    );
  }

  const [connected] = await deps.db
    .select({ userId: stravaConnections.userId })
    .from(stravaConnections)
    .where(eq(stravaConnections.athleteId, job.athleteId))
    .limit(1);

  // An athlete nobody has connected: record the event so it is not
  // reconsidered, and stop.
  if (connected === undefined) {
    await eventClaim(deps.db, job);
    return;
  }

  // A run whose file is already in the log (round 25: one reminder per
  // run, one upload per reminder): pair them, write no reminder, and stop.
  // The match reads Strava's time here; the pairing stores our own clock.
  const uploaded = await unpairedUploadFor(
    deps.db,
    connected.userId,
    job.eventTime,
  );
  //
  // The claim lands only with the pairing (design 278): two reminders
  // read the same unpaired run, and the one whose pairing lost would
  // otherwise be claimed with nothing written, its run never reminded.
  // The pairing is guarded, so a lost one writes nothing, and the job is
  // decided again from what is there now: another upload, or its reminder.
  if (uploaded !== undefined) {
    const pairedAt = nowSeconds();
    await runGuarded(deps.db, [
      ...guarded(
        deps.db,
        pairRunWith(deps.db, uploaded, pairedAt),
        "reminder-pairing",
      ),
      // batch-unguarded -- last in its batch, so nothing hangs on it; a
      // claim another message landed first leaves the guarded pairing as
      // this event's answer
      eventClaim(deps.db, job),
    ]);
    // Decided again either way: a claim that landed stops it at its
    // first read.
    await processReminderJob(deps, job, decisionsLeft - 1);
    return;
  }

  // The reminder email (STR-9; D-43; round 26 #19), owed in the same batch
  // as the bell row it repeats, so neither lands without the other (law
  // 8c). Whether it is owed at all is read first: a batch cannot branch.
  const decidedAt = nowSeconds();
  const zone = await runnerTimeZoneOf(deps, connected.userId);
  // A failed lookup owes no email for this landing. Reckoned in UTC
  // instead, the day could differ from the runner's own — and the same day
  // reckoned both ways is two keys, so two emails.
  const history =
    zone === LOOKUP_FAILED
      ? undefined
      : {
          zone,
          sent: await reminderHistory(deps.db, connected.userId, {
            at: decidedAt,
            zone,
          }),
        };
  // The landing is timed once the reads are done, as its batch goes
  // (#1408): Mark all read clears what is at or before the newest row its
  // list showed, so a row timed before the reads would fall under a list
  // loaded while they ran, and be cleared unseen.
  const landedAt = nowSeconds();
  const email =
    history === undefined
      ? undefined
      : owedReminderEmail(history.sent, {
          userId: connected.userId,
          at: landedAt,
          zone: history.zone,
        });
  //
  // The claim is guarded, and held to what the reads above decided. Two
  // messages for one event can both pass `isClaimed`, and the other may
  // pair the run and claim while this one reads (#1331); or the run's own
  // import may land in that time, with no reminder yet to pair with
  // (#1372). Either way the claim writes nothing, nor do the bell row and
  // the email that hang on it, and the job is decided again from what is
  // there now: a claim stops it at its first read, an import pairs.
  await runGuarded(deps.db, [
    ...guarded(
      deps.db,
      reminderClaim(deps.db, job, connected.userId),
      "reminder-claim",
    ),
    // D-33: zero activity data in the body — no distance, no time, no
    // name. Round 25's words: Strava tells us a run happened, we remind,
    // the runner adds the file.
    notificationInsert(deps.db, {
      createdAt: landedAt,
      userId: connected.userId,
      kind: "strava_reminder",
      subjectId: job.objectId,
      body: STRAVA_REMINDER_BODY,
    }),
    ...(email === undefined ? [] : [deps.owe(email.message, email.notBefore)]),
  ]);
  // Decided again either way, as a pairing is: a claim that landed stops
  // it at its first read.
  await processReminderJob(deps, job, decisionsLeft - 1);
}

/**
 * The event's claim for a reminder: `eventClaim`, written only while the
 * runner has no unpaired import the reminder would be about, asked as the
 * statement runs. In `webhook_events_pk`'s column order.
 */
function reminderClaim(db: CoreDb, job: ReminderJob, userId: string) {
  const uploaded = db
    .select({ one: sql`1` })
    .from(runs)
    .where(unpairedUploadsWhere(userId, job.eventTime));
  return db
    .insert(processedWebhookEvents)
    .select(
      sql`select ${job.objectId}, ${job.aspectType}, ${job.eventTime} where ${notExists(uploaded)}`,
    )
    .onConflictDoNothing();
}

/**
 * The event's claim, on `webhook_events_pk`: a statement for the batch
 * that decides the event. A second claim of one event writes nothing.
 */
function eventClaim(db: CoreDb, job: ReminderJob) {
  return db
    .insert(processedWebhookEvents)
    .values({
      objectId: job.objectId,
      aspectType: job.aspectType,
      eventTime: job.eventTime,
    })
    .onConflictDoNothing();
}

/**
 * Whether this event's claim has landed — on `webhook_events_pk`, the
 * claim's own UNIQUE key.
 */
async function isClaimed(db: CoreDb, job: ReminderJob): Promise<boolean> {
  return await hasRowWhere(
    db,
    processedWebhookEvents,
    processedWebhookEvents.objectId,
    and(
      eq(processedWebhookEvents.objectId, job.objectId),
      eq(processedWebhookEvents.aspectType, job.aspectType),
      eq(processedWebhookEvents.eventTime, job.eventTime),
    ),
  );
}

// No description: nothing reads one, and an unread string is a mutant
// no test can kill.
const LOOKUP_FAILED = Symbol();

/**
 * The bell row an import leaves: which run wants its kit, by its day in
 * the runner's zone, since several runs look alike (the owner's wording,
 * 2026-12-24). The run has no observation yet, so the runner's zone is the
 * only one there is. With none known, or none that could be read, the day
 * is not guessed: reckoned in UTC it could be a day off, so the row says
 * what it said before.
 */
function kitReminderBody(
  startedAt: number,
  zone: string | undefined | typeof LOOKUP_FAILED,
): string {
  return zone === undefined || zone === LOOKUP_FAILED
    ? "Add your kit for the run you just imported."
    : `Add your kit for your ${proseDayLabel(startedAt, zone)} run.`;
}

/**
 * The runner's zone, undefined when none is known, or `LOOKUP_FAILED`. The
 * email is secondary to the bell row, so a failed lookup is reported and
 * never fails the reminder (law 5).
 */
async function runnerTimeZoneOf(
  deps: Pick<ConsumerDeps, "runnerTimeZone" | "captureException">,
  userId: string,
): Promise<string | undefined | typeof LOOKUP_FAILED> {
  try {
    return await deps.runnerTimeZone(userId);
  } catch (error) {
    deps.captureException(error, { userId, surface: "runnerTimeZone" });
    return LOOKUP_FAILED;
  }
}

/**
 * Revoke a Strava grant the user has already been disconnected from.
 *
 * Idempotent by nature: Strava answers 200 to a revoke "whether or not the
 * token was found", so a grant already dead settles the row exactly as a
 * live one does, and there is no local state left to reconcile. A failure here
 * throws so the queue retries; exhausting retries puts it in the DLQ,
 * which is where a grant we could not revoke should end up.
 */
async function processRevokeJob(
  deps: ConsumerDeps,
  job: RevokeJob,
): Promise<void> {
  if (deps.stravaApi === undefined) {
    deps.captureException(
      new Error("strava revoke job with no api configured"),
      {
        surface: "strava-revoke",
      },
    );
    return; // no credentials: retrying will not help
  }

  // The outbox row is the source of truth; the message is only a pointer to
  // it. A duplicate delivery finds nothing and stops, and a lost one is
  // picked up by the digest. The mark says a revoke with this token is on
  // its way, in the statement that reads it, so a reconnect handed the same
  // token either took the row first or sees the mark (#1834). It stops no
  // other delivery: revoking twice is the same as once.
  const [pending] = await deps.db
    .update(stravaRevocations)
    .set({ claimedAt: nowSeconds() })
    .where(eq(stravaRevocations.id, job.revocationId))
    .returning({ refreshToken: stravaRevocations.refreshToken });
  if (pending === undefined) return; // already revoked, or cancelled

  await deps.stravaApi.revoke(pending.refreshToken);
  // Only after Strava confirms. A failure above throws, the queue retries,
  // and the row stays — which is the whole point of writing it down.
  await deps.db
    .delete(stravaRevocations)
    .where(eq(stravaRevocations.id, job.revocationId));
}

async function processJob(
  deps: ConsumerDeps,
  job: ImportJob | ReminderJob | RevokeJob | DeauthorizeJob,
  attempts: number,
): Promise<void> {
  switch (job.type) {
    case "strava_deauthorize": {
      await deauthorizeAthlete(deps.db, job.athleteId, job.eventTime, deps.owe);
      return;
    }
    case "import": {
      await processImportJob(deps, job, attempts);
      return;
    }
    case "strava_reminder": {
      await processReminderJob(deps, job);
      return;
    }
    case "strava_revoke": {
      await processRevokeJob(deps, job);
      return;
    }
  }
}

export async function handleImportsBatch(
  batch: MessageBatch,
  deps: ConsumerDeps,
): Promise<void> {
  await consumeEach(batch, importsQueueMessageSchema, {
    process: (job, delivery) => processJob(deps, job, delivery.attempts),
    invalidMessage: "invalid imports queue message",
    captureException: deps.captureException,
  });
}

/**
DLQ ownership (102 §8): a dead-lettered ImportJob marks the import `failed`
with a user-facing reason and notifies the user — no import ends in
silence. A dead-lettered ReminderJob has no user-visible entity to mark.
Both land on the Desk's Gave up (R-119), in the batch that marks them, so
an operator can retry what the runner cannot: the reminder's row is the
only record it was ever owed, and is keyed by the job itself, which is
what a Retry sends again.

A dead-lettered deauthorization is different: it is a deletion Strava's
API Policy §7.4 requires, and nothing else records that it is owed (law 6).
So the DLQ performs it — the same idempotent delete the consumer would have
made — rather than only reporting that it did not happen. A revoke's
`strava_revocations` row is its own record, which the morning checks
re-drive.
*/
export async function handleImportsDlqBatch(
  batch: MessageBatch,
  deps: DeadLetterDeps,
  tries: number,
): Promise<void> {
  await dlqBatchHandler(
    batch,
    importsQueueMessageSchema,
    deps,
    tries,
    "dead-lettered dialed-imports message",
    async (job): Promise<GaveUpWrites | undefined> => {
      if (job.type === "strava_deauthorize") {
        await deauthorizeAthlete(
          deps.db,
          job.athleteId,
          job.eventTime,
          deps.owe,
        );
        return;
      }
      if (job.type === "strava_reminder") {
        return {
          subject: { kind: "reminder", subjectId: reminderSubject(job) },
          writes: [],
          // Only while the athlete is connected (R-142). A disconnect or a
          // purge clears these rows, and a dead letter landing after it
          // would leave a Strava id nothing clears again.
          onlyIf: sql`EXISTS (SELECT 1 FROM ${stravaConnections} WHERE ${stravaConnections.athleteId} = ${job.athleteId})`,
        };
      }
      if (job.type === "import") return deadImportWrites(deps, job);
      // A revoke: its `strava_revocations` row is its own record.
      return undefined;
    },
  );
}

const DEAD_IMPORT_REASON =
  "We couldn't finish this import after several tries. Upload the file again.";

/**
 * A dead-lettered import's writes: failed, its runner told, its file's
 * deletion owed — unless it already ended, when there is nothing to mark,
 * or another message is at work on it (#870): that message concludes the
 * row, or is dead-lettered for it in its turn.
 */
async function deadImportWrites(deps: DeadLetterDeps, job: ImportJob) {
  const importRow = await importById(deps.db, job.importId);
  if (importRow === undefined) return;
  // Whether it is still this message's to fail is not read here:
  // `failImportWrites`'s guard asks it as the batch runs, and a miss is a
  // no-op (`giveUpEach`).
  return {
    subject: { kind: "import", subjectId: job.importId } as const,
    writes: failImportWrites(deps, importRow, job, DEAD_IMPORT_REASON),
  };
}
