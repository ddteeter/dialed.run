/**
 * Requests to remove an intimate image shared without consent, from
 * someone who may have no account (design 136, decision D-117): the TAKE
 * IT DOWN Act's signed-out path, beside the in-app `intimate` report.
 *
 * **A request whose link is ours hides it at once** (round 35 #58e, the
 * owner's call over D-117's first answer): "A valid request hides the
 * image at once, as a W1 report of the reason does." A link that is not
 * ours names nothing to hide. Every operator is emailed, and a person
 * decides within the 48 hours its `dueAt` keeps. The decision is
 * `feed`'s (`decideRemovalRequest`), because taking something down is;
 * a Decline gives the subject back through `releaseHoldWrites`.
 */
import type { PrimaryCoreDb } from "../../../env";
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import {
  alias,
  type SQLiteColumn,
  type SQLiteTable,
} from "drizzle-orm/sqlite-core";

import {
  entryPhotos,
  moderationActions,
  outfitEntries,
  reviewQueue,
  takedownBlocks,
  takedownRequests,
  userProfiles,
} from "../../../db/schema-core";
import {
  BLOCKED_REASON,
  removalRequestNotice,
  takedownSubjectNamed,
} from "../../../lib/contracts/takedown";
import type {
  TakedownRequestValues,
  TakedownSubject,
} from "../../../lib/contracts/takedown";
import type { PurgeTags } from "../../../lib/cache-tags";
import type { HoldState } from "../../../lib/contracts/hold-states";
import { readInChunks } from "../../../lib/chunked";
import { newUlid } from "../../../lib/ids";
import { isCheckableToken } from "../../../lib/turnstile-token";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { columnWhere, firstRowWhere } from "../../../lib/sql/keyed-read";
import { qualified } from "../../../lib/sql/qualified";
import {
  operatorEmailMessage,
  type EmailReceipt,
  type OwableMessage,
} from "../../ops/outbox";
import { emailDebt } from "../../email";
import {
  claimLimit,
  countInBatchWhere,
  countSend,
  sendClaimOf,
  Uncounted,
  type LimitsPosture,
  type ReceiptFor,
} from "../../ops/limits";
import { adminUserIds } from "../rules";
import { REMOVAL_DUE_SECONDS, removalDueLabel } from "../rules";
import { subjectCacheTagsOf } from "../rules";
import { hiddenNotice, keptNotice } from "../notices";
import { otherPhotosOf, type OtherPhotos } from "../review";
import { photoMatchesOf, type PhotoMatches } from "../review";
import {
  filedSubjectOf,
  namedIds,
  requestSubjectOf,
  requestSubjectsOf,
  subjectPhotoKeysOf,
} from "./request-subject";
import { ipKey, requesterKey } from "./requester-key";
import { counted } from "../limits";
import { requestHolds } from "../review";
import {
  alertRoomSql,
  blockedSql,
  confirmTokenHash,
  filedInHourBesidesSql,
  holdStateSql,
  newConfirmToken,
  TAKEDOWN_ALERTS_PER_HOUR,
  TAKEDOWN_VALVE_PER_HOUR,
  valveHour,
  valveShutSql,
} from "./takedown-limits";

type Db = ReturnType<typeof drizzle<Record<string, never>>>;

/**
 * An email owed once for each row of `from.table` that `from.where`
 * matches as the statement runs: `ops`' `outboxInsertWhere`, handed in
 * as `oweInCore` is, since `ops` imports this module. Every condition
 * here is one request's own row, so a debt is owed once or not at all.
 */
export type OweEmailWhere = (
  message: OwableMessage,
  from: { readonly table: SQLiteTable; readonly where: SQL },
) => BatchItem<"sqlite">;

/**
 * The key the edge purges of removal requests are counted under
 * (`purgePublicPagesFor`), site-wide: a requester may have no account, so
 * there is no runner to count them against. Past its share a held page
 * waits out its 60-second lifetime, which is the guarantee.
 */
export const REMOVAL_REQUESTS_PURGE_KEY = "removal-requests";

export type TakedownRequestResult =
  | { readonly status: "received" }
  | { readonly status: "limited"; readonly until: number }
  | { readonly status: "refused" };

/**
 * What a request needs beyond its form: the Turnstile answer, checked by
 * `verify` (`ops`', handed in, since `ops` imports this module), the
 * visitor's address the limit counts, and whether this deployment limits
 * at all (a real https one does, as Au5's request does).
 */
export interface TakedownRequestInput<
  Attempt extends CheckableAttempt,
> extends TakedownRequestValues {
  readonly attempt: Attempt;
  readonly remoteIp: string | undefined;
  readonly posture: LimitsPosture;
}

export interface TakedownRequestDeps<Attempt extends CheckableAttempt> {
  readonly verify: (attempt: Attempt) => Promise<{ readonly ok: boolean }>;
  readonly oweWhere: OweEmailWhere;
  /**
  `TAKEDOWN_SECRET`, which keys the visitor's IP (design 137); absent, the
  limits match requesters by email alone.
  */
  readonly secret?: string | undefined;
  /**
  `ops`' edge purge, handed in for the reason `verify` is (design 163).
  */
  readonly purge: PurgeTags;
}

/**
What a request's attempt must carry: the token Turnstile is asked about.
*/
interface CheckableAttempt {
  readonly token: string | undefined;
}

/**
 * File a request: a token Turnstile could accept, checked here and
 * refused as Turnstile would refuse it (a form sent before its widget
 * loaded spends nothing), then the visitor's count, then Turnstile, then
 * the requester's count, then one batch of the row, one alert per operator
 * and the requester's receipt — so a request is never recorded without
 * the emails that make its 48 hours someone's job (law 8c). Past the
 * visitor's count, Turnstile is never asked; the requester's count waits
 * for Turnstile, so a visitor who cannot pass it cannot spend a
 * requester's receipts.
 *
 * **A repeat is the first request** (law 8b): the form's key, scoped to
 * the address, finds it, and nothing is written or sent again.
 *
 * **The row decides what the request does** (design 137): its insert
 * writes `hold_state` from the limits as they stand when it runs, then
 * `held_at` only where that state may hide and the link names something
 * a hold moves or already out of public view, and `hid_at` where it is
 * this request that hides it. Every other statement in the
 * batch — the hide, the author's notice, the alerts and the receipt's
 * words — is conditional on the row as written, so what requests sent
 * together do is counted one after another.
 *
 * **The visitor's count is its own write**, before the batch: one email
 * address per request would need its condition three times. A count
 * whose batch then fails costs the visitor one of their hourly sends and
 * nothing else.
 */
export async function fileTakedownRequest<Attempt extends CheckableAttempt>(
  db: PrimaryCoreDb,
  input: TakedownRequestInput<Attempt>,
  deps: TakedownRequestDeps<Attempt>,
  now = nowSeconds(),
): Promise<TakedownRequestResult> {
  const email = input.email.toLowerCase();
  const earlier = await firstRowWhere(
    db,
    takedownRequests,
    and(
      eq(takedownRequests.requesterEmail, email),
      eq(takedownRequests.idempotencyKey, input.idempotencyKey),
    ),
  );
  if (earlier !== undefined) return { status: "received" };
  if (!isCheckableToken(input.attempt.token)) return { status: "refused" };
  const visitorUntil = await visitorCount(db, input, now);
  if (visitorUntil !== undefined) {
    return { status: "limited", until: visitorUntil };
  }
  const verdict = await deps.verify(input.attempt);
  if (!verdict.ok) return { status: "refused" };
  const keys = {
    requesterKey: requesterKey(email),
    ipKey: await ipKey(input.remoteIp, deps.secret),
  };
  const counted = await requestCount(db, input.posture, keys.requesterKey, now);
  if (typeof counted === "number") return { status: "limited", until: counted };
  const id = newUlid();
  const dueAt = now + REMOVAL_DUE_SECONDS;
  const subject = await filedSubjectOf(db, input.location);
  const row = rowOf(id);
  const acts = await rowActs(db, row, subject, now);
  const count = await requestsThisHour(db, now, id);
  await db.batch([
    // batch-unguarded -- every statement after it is held to this row's id
    // (`rowOf`), so a repeat whose key refused the row lands none of them
    db
      .insert(takedownRequests)
      .values({
        id,
        requesterEmail: email,
        signature: input.signature,
        location: input.location,
        subjectType: subject?.subjectType,
        subjectId: subject?.subjectId,
        description: input.description === "" ? undefined : input.description,
        dueAt,
        createdAt: now,
        idempotencyKey: input.idempotencyKey,
        requesterKey: keys.requesterKey,
        ipKey: keys.ipKey,
        holdState: sql`${holdStateSql(keys, now, subject)}`,
        posterUsername: input.posterUsername,
      })
      .onConflictDoNothing(),
    ...acts,
    ...operatorAlerts(
      deps.oweWhere,
      counted,
      { id, dueAt, subject },
      row.alerts(now),
    ),
    ...valveAlerts(db, deps.oweWhere, { now, count }, row.owesSummary(now)),
    ...receipts(
      deps.oweWhere,
      counted,
      { id, email, dueAt, subject },
      { row, now },
    ),
  ]);
  await purgeIfHeld(db, { id, subject }, now, deps.purge);
  return { status: "received" };
}

/**
 * What a request does, written on its own row (`row`) right after the
 * insert or the confirm's claim has recorded the limits' state, in the
 * same batch (design 137):
 *
 * 0. the state `held` for one the valve quieted whose subject is already
 *    out of public view: it hides nothing new, so it holds that subject
 *    whatever the valve says, and its alert follows 2 and 3;
 * 1. `held_at`, where that state may hide and the subject is one a hold
 *    moves or one already out of public view; and `hid_at` beside it
 *    where the subject is still public, so this request is the one that
 *    hides it (the hold runs after these, in the same batch);
 * 2. `alerted_at`, where it may act but newly hid nothing (it held a
 *    subject already out of public view, or nothing) and the hour's
 *    one-by-one alerts have room;
 * 3. the state `valve` for one that held nothing past that room. One that
 *    holds its subject keeps `held` and `held_at`; both owe the valve's
 *    hourly alert (`row.owesSummary`);
 * 4. no state for a link that is not ours, which holds nothing;
 * 5. `declined`, with the block's reason and no operator, for a blocked
 *    requester's: it is recorded, and waits for nobody.
 *
 * One statement each, so each counts what the one before it wrote.
 */
function decisionWrites(
  db: Db,
  row: SQL,
  subject: TakedownSubject | undefined,
  now: number,
): BatchItem<"sqlite">[] {
  const mayAct = and(row, eq(takedownRequests.holdState, "held"));
  const heldNothing = and(mayAct, isNull(takedownRequests.heldAt));
  return [
    ...(subject === undefined
      ? []
      : [
          // batch-unguarded -- one case of the five above, one statement each:
          // only a request the valve passed whose subject is already out of
          // view is held here, and the statements after it read what this one
          // wrote
          db
            .update(takedownRequests)
            .set({ holdState: "held" })
            .where(
              and(
                row,
                eq(takedownRequests.holdState, "valve"),
                subjectOutOfView(subject),
              ),
            ),
          // batch-unguarded -- only a request that may act on a subject it can
          // hold records the hold; one that held nothing is the valve's
          // statement below
          db
            .update(takedownRequests)
            .set({ heldAt: now })
            .where(and(mayAct, subjectHoldable(subject))),
          // batch-unguarded -- only a request that may act on a subject still
          // public records a hide; one already out of view hid nothing
          db
            .update(takedownRequests)
            .set({ hidAt: now })
            .where(and(mayAct, subjectPublic(subject))),
        ]),
    // batch-unguarded -- only a request that hid nothing, while the one-by-one
    // alerts have room, is marked alerted; the rest are the hourly summary's
    db
      .update(takedownRequests)
      .set({ alertedAt: now })
      .where(and(mayAct, isNull(takedownRequests.hidAt), alertRoomSql(now))),
    // batch-unguarded -- only a request that held nothing and was not alerted
    // goes to the valve; every other was settled by a statement above
    db
      .update(takedownRequests)
      .set({ holdState: "valve" })
      .where(and(heldNothing, isNull(takedownRequests.alertedAt))),
    ...(subject === undefined
      ? [
          // batch-unguarded -- only a link that is not ours, which holds
          // nothing, loses its state here
          db
            .update(takedownRequests)
            .set({ holdState: sql`null` })
            .where(mayAct),
        ]
      : []),
    // batch-unguarded -- only a blocked requester's request is declined here;
    // any other is not in that state
    db
      .update(takedownRequests)
      .set({
        status: "declined",
        declineReason: BLOCKED_REASON,
        resolvedAt: now,
      })
      .where(and(row, eq(takedownRequests.holdState, "blocked"))),
  ];
}

/**
 * What the request's row, once written, does in the same batch: its
 * decisions (`decisionWrites`), then the hold where it hid, then the
 * author's notice where it newly hid. Read before the batch, as the
 * notice's recipient is.
 */
async function rowActs(
  db: Db,
  row: ReturnType<typeof rowOf>,
  subject: TakedownSubject | undefined,
  now: number,
): Promise<BatchItem<"sqlite">[]> {
  const hid = holds(row.newlyHid(now));
  const held = holds(row.hid(now));
  const told = subject === undefined ? [] : await holdNotice(db, subject, hid);
  return [
    ...decisionWrites(db, row.written, subject, now),
    ...holdWrites(db, subject, held),
    ...told,
  ];
}

/**
 * What a batch asks of the request it wrote, as predicates on that one
 * row (its id), so every statement after the insert or the confirm's
 * claim acts on the row as that statement left it. `also` narrows each
 * to the batch's own write (the confirm's moment); filing needs none,
 * since its row is new.
 */
function rowOf(id: string, also: SQL = sql`1`) {
  const row = (condition: SQL) =>
    sql`(${takedownRequests.id} = ${id} and ${also} and ${condition})`;
  return {
    /**
    The batch wrote it: an insert a repeat's key refused wrote nothing.
    */
    written: row(sql`1`),
    /**
    It hid its subject at `now`.
    */
    hid: (now: number) => row(sql`${takedownRequests.heldAt} = ${now}`),
    /**
    It is the request that took its subject out of public view at `now`.
    */
    newlyHid: (now: number) => row(sql`${takedownRequests.hidAt} = ${now}`),
    /**
    It hid nothing at `now` (`is not`, so an unset `held_at` answers true).
    */
    hidNothing: (now: number) =>
      row(sql`${takedownRequests.heldAt} is not ${now}`),
    /**
    It alerts every operator one by one: it newly hid its subject, or the hour's allowance had room.
    */
    alerts: (now: number) =>
      row(
        sql`(${takedownRequests.hidAt} = ${now} or ${takedownRequests.alertedAt} = ${now})`,
      ),
    /**
     * It owes the valve's hourly alert instead: quieted by the valve, or
     * holding a subject already out of view past the hour's allowance.
     */
    owesSummary: (now: number) =>
      row(
        sql`(${takedownRequests.holdState} = 'valve' or (${takedownRequests.heldAt} = ${now} and ${takedownRequests.hidAt} is null and ${takedownRequests.alertedAt} is null))`,
      ),
    /**
    Its recorded state is `state`; `isNot` answers true of an unset one.
    */
    is: (state: HoldState) =>
      row(sql`${takedownRequests.holdState} = ${state}`),
    isNot: (state: HoldState) =>
      row(sql`${takedownRequests.holdState} is not ${state}`),
  };
}

/**
A row condition as one for any statement: true while that row exists so.
*/
function holds(condition: SQL): SQL {
  return sql`exists (select 1 from ${takedownRequests} where ${condition})`;
}

/**
An email owed where the request's own row meets `condition`.
*/
function owedWhere(
  oweWhere: OweEmailWhere,
  message: OwableMessage,
  condition: SQL,
): BatchItem<"sqlite"> {
  return oweWhere(message, { table: takedownRequests, where: condition });
}

/**
 * Whether the request's subject is one a hold moves, or one a report
 * already hid, so a request about a kit already in review still pins it
 * there (`review.ts`'s `notHeldByRequest`). A link that is not ours, a
 * subject that does not exist and a removal all answer false.
 */
function subjectHoldable(subject: TakedownSubject): SQL {
  const { table, where } = holdable(subject, HOLD_OR_REVIEW);
  return sql`exists (select 1 from ${table} where ${where})`;
}

/**
Whether the subject is one a request still pins, but no longer public.
*/
function subjectOutOfView(subject: TakedownSubject): SQL {
  return sql`(${subjectHoldable(subject)} and not ${subjectPublic(subject)})`;
}

/**
 * Whether the subject is in a state a hold moves from and on view: still
 * public, and a photo only while its kit is too. A photo still passed on
 * a kit out of view is out of view, so a request holds it without
 * hiding anything new (`holdWrites` then hides the photo's own row).
 */
function subjectPublic(subject: TakedownSubject): SQL {
  const { table, where } = holdable(subject);
  const onView =
    subject.subjectType === "photo"
      ? sql` and exists (select 1 from ${outfitEntries} where ${qualified(outfitEntries, outfitEntries.id)} = ${qualified(entryPhotos, entryPhotos.entryId)} and ${qualified(outfitEntries, outfitEntries.moderationStatus)} = ${HOLD_FROM_STATUS.entry})`
      : sql``;
  return sql`exists (select 1 from ${table} where ${where}${onView})`;
}

/**
 * The edge purge, for a request whose row says it newly hid its subject
 * at `now` (`hid_at`): read back once the batch has landed, since only
 * the row knows (design 163).
 */
async function purgeIfHeld(
  db: Db,
  request: {
    readonly id: string;
    readonly subject: TakedownSubject | undefined;
  },
  now: number,
  purge: PurgeTags,
): Promise<void> {
  if (request.subject === undefined) return;
  const written = await firstRowWhere(
    db,
    takedownRequests,
    eq(takedownRequests.id, request.id),
  );
  if (written?.hidAt === now) await purgeHeld(db, request.subject, purge);
}

/**
 * The requester's receipt, in the words the row as written earns: hidden
 * where it hid, waiting where it waits on its confirm, and otherwise
 * received. Every one carries the confirm link, which proves the address,
 * and says what the request is about (`aboutOf`). One dedupe key, and exactly one of the three conditions holds;
 * the plain receipt is owed first, so a second debt on the key (which
 * takes over the row's id and keeps its words) could never carry it.
 */
function receipts(
  oweWhere: OweEmailWhere,
  counted: EmailReceipt<"removal_request_received">,
  request: {
    readonly id: string;
    readonly email: string;
    readonly dueAt: number;
    readonly subject: TakedownSubject | undefined;
  },
  at: Readonly<{ row: ReturnType<typeof rowOf>; now: number }>,
): BatchItem<"sqlite">[] {
  const { row, now } = at;
  const receipt = (
    words: { readonly isHidden: boolean; readonly waits: boolean },
    condition: SQL,
  ) =>
    owedWhere(
      oweWhere,
      emailDebt(
        counted,
        {
          to: { address: request.email },
          template: {
            kind: "removal_request_received",
            dueAt: request.dueAt,
            isHidden: words.isHidden,
            // SA-L18: the request, not a token; the token is minted when
            // the receipt is sent (`mintReceiptConfirmToken`), and only
            // while the request is pending and unconfirmed.
            confirmRequestId: request.id,
            waits: words.waits,
            about: aboutOf(request.subject),
          },
        },
        { dedupeKey: `removal_request_received:${request.id}` },
      ),
      condition,
    );
  return [
    receipt(
      { isHidden: false, waits: false },
      sql`${row.hidNothing(now)} and ${row.isNot("confirm")}`,
    ),
    receipt({ isHidden: true, waits: false }, row.hid(now)),
    receipt({ isHidden: false, waits: true }, row.is("confirm")),
  ];
}

/**
 * What a receipt names its request as about: a kit of ours or a photo on
 * one, by the kit's id, or something that is not ours. Never the link as
 * typed.
 */
function aboutOf(subject: TakedownSubject | undefined) {
  if (subject === undefined) return { kind: "elsewhere" as const };
  return {
    kind:
      subject.subjectType === "entry" ? ("kit" as const) : ("photo" as const),
    entryId: subject.entryId,
  };
}

/**
 * SA-L18: the confirm token a receipt's link carries, minted when the
 * receipt is sent rather than when the request is filed, so the outbox row
 * that owes it never holds a live token. Only its hash is written, and
 * only while the request is unconfirmed and pending, or a blocked
 * requester's (design 137: its receipt is any other's): `undefined` once
 * it was confirmed or decided, and the receipt then goes without the
 * link. A second send mints again, and the last token sent is the one
 * that works.
 */
export async function mintReceiptConfirmToken(
  // Any dialed-core handle: the outbox's drain asks with its own.
  db: DrizzleD1Database<Record<string, unknown>>,
  requestId: string,
): Promise<string | undefined> {
  const { token, hash } = await newConfirmToken();
  const open = or(
    eq(takedownRequests.status, "pending"),
    eq(takedownRequests.holdState, "blocked"),
  );
  const minted = await db
    .update(takedownRequests)
    .set({ confirmTokenHash: hash })
    .where(
      and(
        eq(takedownRequests.id, requestId),
        open,
        isNull(takedownRequests.confirmedAt),
      ),
    )
    .returning({ id: takedownRequests.id });
  return minted.length === 0 ? undefined : token;
}

/**
 * Design 163: a kit a request hid leaves the edge now, not within the
 * TTL — the open web's `/kit/<id>` is a link `/takedown` takes. So does a
 * held photo's kit, whose page shows it, and the purge deletes the
 * photo's public copy (D-153, design 163 step 8).
 */
async function purgeHeld(
  db: Db,
  subject: TakedownSubject,
  purge: PurgeTags,
): Promise<void> {
  purge(await subjectCacheTagsOf(db, subject.subjectType, subject.subjectId));
}

/**
 * When the visitor's hourly tries run out, the moment they return;
 * nothing when this deployment does not limit or the visitor may try.
 * Counted before Turnstile is asked, so a visitor past it costs no check.
 */
async function visitorCount(
  db: Db,
  input: {
    readonly posture: LimitsPosture;
    readonly remoteIp: string | undefined;
  },
  now: number,
): Promise<number | undefined> {
  if (!input.posture.isLimited) return undefined;
  const counted = await countSend(
    db,
    "takedown",
    input.remoteIp ?? "unknown",
    now,
  );
  const claim = sendClaimOf(counted);
  return claim.isAllowed ? undefined : claim.until;
}

/**
 * When the requester's receipts run out, the moment they return; else
 * the receipt the request's emails are built with: the requester's
 * count, or, where this deployment does not limit, the reason none was
 * made. The receipts are counted by `requesterKey`, so every address
 * that reaches one inbox shares one allowance. Counting is the write that
 * spends a send. It lands before the filing's batch, as the visitor's
 * count does, and a limit counts attempts: a filing whose batch fails has
 * spent its count.
 */
async function requestCount(
  db: Db,
  posture: LimitsPosture,
  requester: string,
  now: number,
): Promise<number | ReceiptFor<"takedown-to" | "limits off">> {
  if (!posture.isLimited) return new Uncounted("limits off", posture);
  const receipt = await claimLimit(db, "takedown-to", requester, now);
  return receipt.isAllowed ? receipt.receipt : receipt.until;
}

/**
 * One "Removal request, due by …" per operator, where the request alerts
 * one by one (`onlyIf`): at filing, or at its confirm (design 137).
 */
function operatorAlerts(
  oweWhere: OweEmailWhere,
  counted: EmailReceipt<"removal_requested">,
  request: {
    readonly id: string;
    readonly dueAt: number;
    readonly subject: TakedownSubject | undefined;
  },
  onlyIf: SQL,
): BatchItem<"sqlite">[] {
  // An operator's mail, drained ahead of every other email (design 232).
  return adminUserIds().map((userId) =>
    owedWhere(
      oweWhere,
      operatorEmailMessage(
        counted,
        {
          to: { userId },
          template: {
            kind: "removal_requested",
            dueAt: request.dueAt,
            isOurs: request.subject !== undefined,
          },
        },
        `removal_requested:${request.id}:${userId}`,
        // Checked again at the send (#1836): decided since, it goes unsent.
        { removal: { kind: "request", id: request.id } },
      ),
      onlyIf,
    ),
  );
}

/**
 * The busy-hour email's count (R62·349): `filedInHourBesidesSql`'s
 * requests, and the one that may owe the email. Read just before its
 * batch, since the email's payload is a value, so requests filed in the
 * same moment may each miss the others: the email is a heads-up.
 */
async function requestsThisHour(db: PrimaryCoreDb, now: number, id: string) {
  const others = await db
    .select({ n: sql<number>`count(*)` })
    .from(takedownRequests)
    .where(filedInHourBesidesSql(now, id));
  return counted(others) + 1;
}

/**
 * The valve's one alert per operator in an hour from the first (design
 * 137), where the request was quieted (`onlyIf`). Each operator's alert
 * is counted (`takedown-valve`), only where the request was quieted, and
 * owed only while that count allows: the first the valve quiets alerts,
 * and those it quiets in the hour after wait for the Desk, even once the
 * first has been sent. The count's hour runs from the first alert; the
 * dedupe key is the clock hour, so two at once still owe one row.
 * `count` is the hour's requests (`requestsThisHour`).
 */
function valveAlerts(
  db: Db,
  oweWhere: OweEmailWhere,
  hourOf: { readonly now: number; readonly count: number },
  onlyIf: SQL,
): BatchItem<"sqlite">[] {
  const hour = String(valveHour(hourOf.now));
  return adminUserIds().flatMap((userId) => {
    const alerts = countInBatchWhere(
      db,
      "takedown-valve",
      userId,
      holds(onlyIf),
      hourOf.now,
    );
    const alert = owedWhere(
      oweWhere,
      operatorEmailMessage(
        alerts.receipt,
        {
          to: { userId },
          template: {
            kind: "takedown_valve",
            // Still written for a build that reads only it (law 9).
            perHour: TAKEDOWN_VALVE_PER_HOUR,
            count: hourOf.count,
            hideLimit: TAKEDOWN_VALVE_PER_HOUR,
            emailLimit: TAKEDOWN_ALERTS_PER_HOUR,
          },
        },
        `takedown_valve:${hour}:${userId}`,
      ),
      sql`${onlyIf} and ${alerts.allowed}`,
    );
    return [alerts.count, alert];
  });
}

/**
 * Hide what a request's link names, in the request's own batch, into the
 * state a report's hide uses: `hidden_pending_review`, "not public, a
 * person will look". Only from a public state — never over a removal,
 * and never over a photo the classifier flagged — so a request can take
 * a subject out of sight and never bring one back; and only where the
 * row as written says it held (`onlyIf`). Where it held a subject already
 * out of view this matches nothing, but for a photo still passed on a kit
 * out of view, which it hides, so the photo stays hidden when the kit
 * comes back, until the request is decided.
 */
function holdWrites(
  db: Db,
  subject: TakedownSubject | undefined,
  onlyIf: SQL,
): BatchItem<"sqlite">[] {
  return subject === undefined
    ? []
    : [
        visibilityWrites[subject.subjectType](db, subject.subjectId, {
          hold: true,
          when: onlyIf,
        }),
      ];
}

/**
 * The author's notice that a request hid their kit or photo (R-163; owner,
 * 2026-10-24): the hide notice a report's hide sends (D-145), unchanged,
 * raised where the row says it hid (`onlyIf`). The author is read before
 * the batch, which cannot branch. `hid_at` is stamped only where the
 * subject was still public in the same batch, so a subject a report
 * already hid, or a removal already took, is not told it was hidden
 * again. Suspected CSAM is not known yet when a request lands; the
 * quarantine that may follow tells nobody anything more (D-70).
 */
function holdNotice(
  db: Db,
  subject: TakedownSubject,
  onlyIf: SQL,
): Promise<BatchItem<"sqlite">[]> {
  return hiddenNotice(db, subject.subjectType, subject.subjectId, onlyIf);
}

/**
 * A subject in one of `states`, and the row it names: by default those a
 * hold moves from (the hold's own `where`, `visibilityWrites`, so the
 * notice and the hide cannot disagree about what "public" is), or
 * `HOLD_OR_REVIEW`, which adds a subject a report already hid.
 */
function holdable(
  subject: TakedownSubject,
  states: Readonly<Record<TakedownSubject["subjectType"], SQL>> = HOLD_FROM,
) {
  const { table, id } = SUBJECT_ROWS[subject.subjectType];
  return {
    table,
    where: and(eq(id, subject.subjectId), states[subject.subjectType]),
  };
}

/**
 * The operator's decision on a request (`feed`'s `decideRemovalRequest`)
 * as the request records it, written only where `claimable` still holds
 * as the batch runs: the claim the decision's email and give-back follow.
 */
export function requestDecidedWrite(
  db: Db,
  decision: Readonly<{
    outcome: "removed" | "declined";
    reason?: string | undefined;
    now: number;
    actorId: string;
  }>,
  claimable: SQL | undefined,
) {
  return db
    .update(takedownRequests)
    .set({
      status: decision.outcome,
      // None for a removal, over a lapse's that its claim takes
      // (`lapsedBySweep`).
      declineReason: decision.reason ?? sql`null`,
      resolvedAt: decision.now,
      resolvedBy: decision.actorId,
    })
    .where(claimable);
}

/**
 * The takedown's hold on the request (`moderateContent`'s `heldTo`): it
 * fails the takedown's batch when the request is no longer pending, or no
 * longer as the page showed it (`asShown`), as it lands, setting its
 * status, which may not be empty, to nothing. `refused` reads that
 * failure.
 */
export function stillPendingHold(db: Db, requestId: string, asShown: SQL) {
  const status = sql<"pending">`(case when ${takedownRequests.status} = 'pending' and ${asShown} then ${takedownRequests.status} else null end)`;
  return {
    statement: db
      .update(takedownRequests)
      .set({ status })
      .where(eq(takedownRequests.id, requestId)),
    refused: (error: unknown) => {
      const text = String(error);
      return (
        text.includes("NOT NULL") && text.includes("takedown_requests.status")
      );
    },
  };
}

/**
Each subject type's table, and its id.
*/
const SUBJECT_ROWS = {
  entry: { table: outfitEntries, id: outfitEntries.id },
  photo: { table: entryPhotos, id: entryPhotos.id },
} as const;

/**
 * A Decline's give-back, for the decision's batch: the subject the
 * request hid goes back to what an approval leaves (`ok`, and a photo to
 * `pending`, never `pass`, as `resolveReview` does) — but only when
 *
 * - this request is the one just declined (`declinedAt` is the
 *   decision's moment, so a batch whose claim did not land restores
 *   nothing);
 * - no review row is still open on the subject (reports hid it too, and
 *   that is a person's call still to make); and
 * - no other request for it still holds it (`requestHolds`).
 *
 * Its author's "left it up" goes first (R-163: the hide notice's "We'll
 * tell you what we decide", kept), under the same conditions and only
 * while the subject is still in the state a hold leaves (`subjectHeld`),
 * so they are told exactly where the give-back after it acts. The author
 * is read before the batch, which cannot branch. A link that is not ours
 * gives back nothing and tells nobody.
 */
export async function releaseHoldWrites(
  db: Db,
  request: { readonly id: string; readonly declinedAt: number },
  subject: TakedownSubject | undefined,
): Promise<BatchItem<"sqlite">[]> {
  if (subject === undefined) return [];
  const thisDeclined = and(
    eq(takedownRequests.id, request.id),
    eq(takedownRequests.status, "declined"),
    eq(takedownRequests.resolvedAt, request.declinedAt),
  );
  const reviewOpen = and(
    eq(reviewQueue.subjectType, subject.subjectType),
    eq(reviewQueue.subjectId, subject.subjectId),
    inArray(reviewQueue.status, ["pending", "reviewing"]),
  );
  const otherHolds = requestHolds(
    sql`${and(
      eq(takedownRequests.subjectType, subject.subjectType),
      eq(takedownRequests.subjectId, subject.subjectId),
      ne(takedownRequests.id, request.id),
    )}`,
  );
  const when = and(
    exists(rowsWhere(db, takedownRequests, thisDeclined)),
    notExists(rowsWhere(db, reviewQueue, reviewOpen)),
    sql`not ${otherHolds}`,
  );
  const told = await keptNotice(
    db,
    subject.subjectType,
    subject.subjectId,
    sql`${and(when, subjectHeld(subject))}`,
  );
  return [
    ...told,
    visibilityWrites[subject.subjectType](db, subject.subjectId, {
      hold: false,
      when,
    }),
  ];
}

/**
 * Whether the subject is in the state a hold leaves it in, "not public, a
 * person will look": the state a give-back moves it from.
 */
function subjectHeld(subject: TakedownSubject): SQL {
  const { table, where } = holdable(subject, {
    entry: eq(outfitEntries.moderationStatus, "hidden_pending_review"),
    photo: eq(entryPhotos.screenStatus, "hidden_pending_review"),
  });
  return sql`exists (select 1 from ${table} where ${where})`;
}

function rowsWhere(
  db: Db,
  table: typeof takedownRequests | typeof reviewQueue,
  where: SQL | undefined,
) {
  return db
    .select({ one: sql`1` })
    .from(table)
    .where(where);
}

/**
 * The states a hold may start from: public, never a removal, and never a
 * photo the classifier flagged.
 */
const HOLD_FROM_STATUS = { entry: "ok" } as const;

const HOLD_FROM = {
  entry: eq(outfitEntries.moderationStatus, HOLD_FROM_STATUS.entry),
  photo: inArray(entryPhotos.screenStatus, ["pending", "pass"]),
} as const;

/**
 * The states a request still pins: those a hold moves from, the one a
 * report's hide or a request's hold leaves (not public, a person will
 * look), and `removed`, where a copyright hold keeps it until a
 * counter-notice may give it back.
 */
const HOLD_OR_REVIEW = {
  entry: inArray(outfitEntries.moderationStatus, [
    "ok",
    "hidden_pending_review",
    "removed",
  ]),
  photo: inArray(entryPhotos.screenStatus, [
    "pending",
    "pass",
    "hidden_pending_review",
    "removed",
  ]),
} as const;

/**
 * One subject's visibility, held or given back, per subject type: the
 * column, the state a hold leaves, the states it may start from, and
 * what a give-back restores. `when` is the give-back's extra condition.
 */
const visibilityWrites: Record<
  TakedownSubject["subjectType"],
  (
    db: Db,
    subjectId: string,
    change: { readonly hold: boolean; readonly when: SQL | undefined },
  ) => BatchItem<"sqlite">
> = {
  entry: (db, subjectId, { hold, when }) => {
    // The hold's start is `HOLD_FROM.entry`'s one state, so a ternary
    // inside the comparison says both directions.
    const from = eq(
      outfitEntries.moderationStatus,
      hold ? HOLD_FROM_STATUS.entry : "hidden_pending_review",
    );
    // batch-unguarded -- moves only a kit in the state this change starts from
    // (public for a hold, held for a give-back) and under `when`; one a
    // moderator or its owner moved since stays as it is, and the request's own
    // row records what was held
    return db
      .update(outfitEntries)
      .set({ moderationStatus: hold ? "hidden_pending_review" : "ok" })
      .where(and(eq(outfitEntries.id, subjectId), from, when));
  },
  photo: (db, subjectId, { hold, when }) => {
    const from = hold
      ? HOLD_FROM.photo
      : eq(entryPhotos.screenStatus, "hidden_pending_review");
    // batch-unguarded -- moves only a photo in the state this change starts
    // from (as `HOLD_FROM` lists for a hold, held for a give-back) and under
    // `when`; one moved since stays as it is, and the request's own row records
    // what was held
    return db
      .update(entryPhotos)
      .set({ screenStatus: hold ? "hidden_pending_review" : "pending" })
      .where(and(eq(entryPhotos.id, subjectId), from, when));
  },
};

export type TakedownConfirmResult = "confirmed" | "decided" | "not_found";

/**
 * A requester's confirm (design 137), which proves the request's address:
 * `confirmed_at` is what Block and decline all reads. A request past the
 * cap also waited for it, and now does what it would have done at filing — hides a link of
 * ours and alerts the operators — unless the valve has shut since, when it
 * owes the valve's alert instead. A repeat is the first confirm; a
 * request already decided stays decided.
 *
 * The claim (`confirmed_at` still NULL, the request still pending)
 * writes what the confirm does, from the valve as it stands when the
 * claim runs, and every other statement in the batch acts only where
 * this claim landed — so a confirm that races itself sends each alert
 * once, and one that races a decision does nothing.
 */
export async function confirmTakedownRequest(
  db: PrimaryCoreDb,
  token: string,
  effects: { readonly oweWhere: OweEmailWhere; readonly purge: PurgeTags },
  now = nowSeconds(),
): Promise<TakedownConfirmResult> {
  const request = await firstRowWhere(
    db,
    takedownRequests,
    eq(takedownRequests.confirmTokenHash, await confirmTokenHash(token)),
  );
  if (request === undefined) return "not_found";
  // A blocked requester's link answers as any other's, and does nothing:
  // its request is not pending, so the claim below lands nowhere and the
  // batch held to it writes nothing.
  const isBlocked = request.holdState === "blocked";
  if (!isBlocked && request.status !== "pending") return "decided";
  if (request.confirmedAt !== null) return "confirmed";
  // SA-L18: a confirm link lasts as long as the request's 48 hours, and
  // past them answers as an unknown link (owner, 2026-11-16).
  if (now > request.dueAt) return "not_found";
  const claim = and(
    eq(takedownRequests.id, request.id),
    isNull(takedownRequests.confirmedAt),
    eq(takedownRequests.status, "pending"),
  );
  // A request that already acted, or that hides nothing, waits on no
  // confirm: pressing it proves the address and does nothing else.
  if (request.holdState !== "confirm") {
    await db.update(takedownRequests).set({ confirmedAt: now }).where(claim);
    return "confirmed";
  }
  const subject = await requestSubjectOf(db, request);
  const keys = {
    requesterKey: request.requesterKey ?? requesterKey(request.requesterEmail),
    ipKey: request.ipKey ?? undefined,
  };
  const state = sql<HoldState>`(case when ${blockedSql(keys)} then 'blocked' when ${valveShutSql(now, subject)} then 'valve' else 'held' end)`;
  // This claim's moment, on a request still pending: a second press in
  // the same second whose batch lands after a decision acts on nothing.
  const row = rowOf(
    request.id,
    sql`(${eq(takedownRequests.confirmedAt, now)} and ${eq(takedownRequests.status, "pending")})`,
  );
  const acts = await rowActs(db, row, subject, now);
  const count = await requestsThisHour(db, now, request.id);
  await db.batch([
    // batch-unguarded -- a request another press confirmed or decided is not
    // claimed again; the acts and alerts after it are each tied to this claim's
    // own moment on the row (`row`), so they then match nothing
    db
      .update(takedownRequests)
      .set({ confirmedAt: now, holdState: state })
      .where(claim),
    ...acts,
    // Owed only where this confirm's claim landed, once.
    ...operatorAlerts(
      effects.oweWhere,
      new Uncounted("claimed"),
      { id: request.id, dueAt: request.dueAt, subject },
      row.alerts(now),
    ),
    ...valveAlerts(db, effects.oweWhere, { now, count }, row.owesSummary(now)),
  ]);
  await purgeIfHeld(db, { id: request.id, subject }, now, effects.purge);
  return "confirmed";
}

/**
 * One pending request as Review shows it: what was asked, by whom, and
 * how long is left. `subject` is what the link points at when it is ours,
 * read again from `location` so Review can link the photo by its key (or
 * the photo filing recorded, for a public copy's URL: `./request-subject`).
 */
export interface PendingTakedownRequest {
  readonly id: string;
  readonly requesterEmail: string;
  readonly signature: string;
  readonly location: string;
  readonly description: string | undefined;
  /**
  Who posted it, as the requester gave it (round 37 #59g): their word, never checked.
  */
  readonly posterUsername: string | undefined;
  /**
   * Whose it is: the handle of the runner whose kit the link names, read
   * from that kit, as every other Desk row's owner is; `undefined` for a
   * link that is not ours, a kit gone since, or an owner with no handle.
   */
  readonly owner: string | undefined;
  readonly subject: TakedownSubject | undefined;
  readonly createdAt: number;
  readonly dueAt: number;
  readonly due: string;
  /**
  What filing decided (design 137); `undefined` for a link that is not ours, which hides nothing.
  */
  readonly holdState: HoldState | undefined;
  /**
  Its requester's open set (`requesterOpenOf`), across every page: what Block and decline all declines with it, and is held to.
  */
  readonly requesterOpen: RequesterOpen;
  /**
  Whether its receipt's link was pressed, so its address is proved and a block reaches it.
  */
  readonly isConfirmed: boolean;
  /**
  Whether it was filed with a network key, so a block reaches its network.
  */
  readonly hasNetworkKey: boolean;
  /**
   * The posting runner's other photos (D-117, R-145 c), when the link is
   * ours; `undefined` when it is not, since then nobody is known.
   */
  readonly otherPhotos: OtherPhotos | undefined;
  /**
   * Photos from any runner, private included, that match the linked one by
   * fingerprint (D-142, design 146); `undefined` when the link is not ours.
   */
  readonly photoMatches?: PhotoMatches | undefined;
  /**
   * The stored key of the photo the request names, for its tile on the
   * row (SA-M24); `undefined` for a kit, a link not ours, or a photo gone.
   */
  readonly subjectPhotoKey: string | undefined;
}

/**
 * A requester's open set as Review shows it and Block and decline all is
 * held to (owner, 2026-12-12): how many requests are in it, and when the
 * newest was filed. Counted across every page, so the question's "all N"
 * is the number the press declines.
 */
export interface RequesterOpen {
  readonly count: number;
  readonly newestAt: number;
  /**
  When the page read it: a press is refused once a request of the set was filed or settled since (`noneMovedSince`).
  */
  readonly readAt: number;
}

/**
The open set's rows, read beside the request they belong to.
*/
const OPEN_SET = "requester_open";

/**
The requests of a set read for what moved since the page, beside the press's own.
*/
const MOVED_SET = "requester_moved";

/**
 * No request with both the pressed request's keys filed or settled in a
 * second after the one the page read its open set in: a count and a
 * newest time alone match a set whose members changed, one settled and
 * another filed. The settled half is what does the work: a filing after
 * the read raises the newest time already, and its half stays only so
 * the guard reads as what it means. Within the read's own second the
 * count and newest time still hold the press, since a request is filed
 * and read in one second as a matter of course. A pending request is never deleted (retention
 * takes only resolved ones, by `resolved_at`), so none leaves the set
 * unseen. With either key missing, `=` is never true, and the set is the
 * request alone, held by its own pending claim.
 */
function noneMovedSince(
  request: Readonly<{ requesterKey: string | null; ipKey: string | null }>,
  readAt: number,
): SQL {
  const moved = alias(takedownRequests, MOVED_SET);
  const column = (
    name: "requesterKey" | "ipKey" | "createdAt" | "resolvedAt",
  ) => qualified(moved, moved[name]);
  return sql`not exists (select 1 from ${takedownRequests} as ${sql.identifier(MOVED_SET)} where ${column("requesterKey")} = ${request.requesterKey} and ${column("ipKey")} = ${request.ipKey} and (${column("createdAt")} > ${readAt} or ${column("resolvedAt")} > ${readAt}))`;
}

/**
 * A request's open set (design 137), counted: the pending requests Block
 * and decline all declines with it, which are those sharing both its keys
 * as filed, itself among them while it is pending. With either key
 * missing, it alone. `of` is a request read (Block's) or the listed row's
 * own columns (Review's), so both count one set. Each count is a search
 * by one of its keys' indexes (`takedown_requests_ip_status` as SQLite
 * plans it): a flood is read once per row it lists.
 */
function requesterOpenOf(
  of: Readonly<{ requesterKey: unknown; ipKey: unknown; createdAt: unknown }>,
) {
  const open = alias(takedownRequests, OPEN_SET);
  const alone = sql`(${of.requesterKey} is null or ${of.ipKey} is null)`;
  const from = sql`${takedownRequests} as ${sql.identifier(OPEN_SET)} where ${qualified(open, open.requesterKey)} = ${of.requesterKey} and ${qualified(open, open.status)} = 'pending' and ${qualified(open, open.ipKey)} = ${of.ipKey}`;
  return {
    openCount: sql<number>`(case when ${alone} then 1 else (select count(*) from ${from}) end)`,
    openNewestAt: sql<number>`(case when ${alone} then ${of.createdAt} else (select max(${qualified(open, open.createdAt)}) from ${from}) end)`,
  };
}

/**
 * What Review reads of a pending request: what it shows, whether it has
 * a network key, whether it was confirmed, and its requester's open set.
 * Not the confirm token's hash. Built on call, so its SQL is not made at
 * module load.
 */
function listedColumns() {
  return {
    id: takedownRequests.id,
    requesterEmail: takedownRequests.requesterEmail,
    signature: takedownRequests.signature,
    location: takedownRequests.location,
    description: takedownRequests.description,
    posterUsername: takedownRequests.posterUsername,
    createdAt: takedownRequests.createdAt,
    dueAt: takedownRequests.dueAt,
    holdState: takedownRequests.holdState,
    ipKey: takedownRequests.ipKey,
    confirmedAt: takedownRequests.confirmedAt,
    ...requesterOpenOf({
      requesterKey: qualified(takedownRequests, takedownRequests.requesterKey),
      ipKey: qualified(takedownRequests, takedownRequests.ipKey),
      createdAt: qualified(takedownRequests, takedownRequests.createdAt),
    }),
  };
}

/**
Whether a request waits on its confirm: 1, after those that may act (0).
*/
const WAITS = sql<number>`(${takedownRequests.holdState} is 'confirm')`;

/**
 * A page's place in Review's order, `<waits>.<due_at>.<id>`: the last
 * request of the page before (`removalRequestsSearch` admits nothing else).
 */
function keyOfCursor(after: string) {
  const [waits, dueAt, id] = after.split(".", 3);
  return sql`(${Number(waits)}, ${Number(dueAt)}, ${id})`;
}

/**
The pending requests at or before (`<=`) or after (`>`) a page's place.
*/
function pendingFrom(after: string | undefined, side: ">" | "<="): SQL {
  const pending = eq(takedownRequests.status, "pending");
  if (after === undefined) return pending;
  const key = sql`(${WAITS}, ${takedownRequests.dueAt}, ${takedownRequests.id})`;
  return sql`${pending} and ${key} ${sql.raw(side)} ${keyOfCursor(after)}`;
}

/**
 * The open requests after `after` (from the top when there is none), those
 * that may act first and then those waiting on a confirm, each soonest
 * due first and then by id — the order an operator must work them in, and
 * one a page ends and the next starts on. Read on
 * `takedown_requests_status_due`.
 */
function listedRows(db: Db, limit: number, after: string | undefined) {
  return db
    .select(listedColumns())
    .from(takedownRequests)
    .where(pendingFrom(after, ">"))
    .orderBy(WAITS, asc(takedownRequests.dueAt), asc(takedownRequests.id))
    .limit(limit);
}

/**
 * One page of Review's removal requests (owner, 2026-11-24): `limit` of
 * them after `after`, the page after this one as `next` (nothing on the
 * last), and how many pending requests come `before` it. Keyed, not
 * counted, so a request decided or lapsed since moves no other past the
 * page's place. A request confirmed since moves from waiting to may act,
 * at its own due time, and a pass from the top reaches it there.
 */
export async function pendingTakedownPage(
  db: Db,
  page: { readonly after?: string | undefined; readonly now?: number },
  limit = 50,
): Promise<{
  readonly requests: PendingTakedownRequest[];
  readonly next: string | undefined;
  readonly before: number;
}> {
  const { after, now = nowSeconds() } = page;
  // One past the page, to know whether there is a next one.
  const read = await listedRows(db, limit + 1, after);
  const last = read.length > limit ? read[limit - 1] : undefined;
  const before =
    after === undefined
      ? 0
      : counted(
          await db
            .select({ n: sql<number>`count(*)` })
            .from(takedownRequests)
            .where(pendingFrom(after, "<=")),
        );
  return {
    requests: await describedRows(db, read.slice(0, limit), now),
    next: last === undefined ? undefined : cursorAt(last),
    before,
  };
}

/**
A row's place as the next page's `after`.
*/
function cursorAt(row: {
  readonly holdState: string | null;
  readonly dueAt: number;
  readonly id: string;
}): string {
  const waits = row.holdState === "confirm" ? "1" : "0";
  return `${waits}.${String(row.dueAt)}.${row.id}`;
}

/**
 * The first `limit` open requests in Review's order
 * (`pendingTakedownPage` for the pages past them).
 */
export async function pendingTakedownRequests(
  db: Db,
  now = nowSeconds(),
  limit = 50,
): Promise<PendingTakedownRequest[]> {
  return describedRows(db, await listedRows(db, limit, undefined), now);
}

/**
What Review shows of each row read, and the others listed beside it.
*/
async function describedRows(
  db: Db,
  rows: Awaited<ReturnType<typeof listedRows>>,
  now: number,
): Promise<PendingTakedownRequest[]> {
  const subjects = await requestSubjectsOf(db, rows);
  const photoKeys = await subjectPhotoKeysOf(db, subjects);
  const listed = rows.map((row, index) => ({ row, subject: subjects[index] }));
  const owners = await ownersOf(db, subjects);
  const others = await otherPhotosOf(
    db,
    listed.flatMap(({ subject }) => subject ?? []),
  );
  const matches = await photoMatchesOf(
    db,
    listed.flatMap(({ subject }) => subject ?? []),
  );
  return listed.map(({ row, subject }) => ({
    id: row.id,
    requesterEmail: row.requesterEmail,
    signature: row.signature,
    location: row.location,
    description: row.description ?? undefined,
    posterUsername: row.posterUsername ?? undefined,
    owner: subject && owners.get(subject.entryId),
    subject,
    otherPhotos:
      subject && others.get(`${subject.subjectType}:${subject.subjectId}`),
    photoMatches:
      subject && matches.get(`${subject.subjectType}:${subject.subjectId}`),
    subjectPhotoKey: subject && photoKeys.get(subject.subjectId),
    createdAt: row.createdAt,
    dueAt: row.dueAt,
    due: removalDueLabel(row.dueAt, now),
    holdState: row.holdState ?? undefined,
    requesterOpen: {
      count: row.openCount,
      newestAt: row.openNewestAt,
      readAt: now,
    },
    isConfirmed: row.confirmedAt !== null,
    hasNetworkKey: row.ipKey !== null,
  }));
}

/**
How many requests are pending in all, listed or not.
*/
export async function pendingTakedownCount(db: Db): Promise<number> {
  return counted(
    await db
      .select({ n: sql<number>`count(*)` })
      .from(takedownRequests)
      .where(eq(takedownRequests.status, "pending")),
  );
}

/**
 * A request the lapse sweep declined (`declineLapsedRequests`): for its
 * lapsed confirm, by no operator. A removal whose own takedown landed
 * before the sweep still claims it, so the requester is told.
 */
export function lapsedBySweep(): SQL {
  return sql`(${takedownRequests.status} = 'declined' and ${takedownRequests.declineReason} = ${LAPSED_REASON} and ${takedownRequests.resolvedBy} is null)`;
}

/**
 * A request still waiting on its confirm once its 48 hours are past is
 * declined, with no operator and no email: its link has lapsed, and it
 * hid nothing, so it gives nothing back. Re-runnable (law 1). Not one
 * whose Take it down is on record (`takedownOnRecord`): its decision is
 * still to be claimed, by a repeat of that press or a fresh one, and the
 * requester told.
 */
export async function declineLapsedRequests(
  db: Db,
  now = nowSeconds(),
): Promise<void> {
  const undecided = notExists(takedownOnRecord(db));
  await db
    .update(takedownRequests)
    .set({ status: "declined", declineReason: LAPSED_REASON, resolvedAt: now })
    .where(
      and(
        eq(takedownRequests.status, "pending"),
        eq(takedownRequests.holdState, "confirm"),
        lt(takedownRequests.dueAt, now),
        undecided,
      ),
    );
}

/**
 * A Take it down recorded for the request a statement reads: an audit row
 * on the subject the request stored, whose reason carries its notice
 * (`removalRequestNotice`). By `moderation_actions_subject`, so a seek.
 * A request that stored no subject has none.
 */
function takedownOnRecord(db: Db) {
  const request = (column: SQLiteColumn) => qualified(takedownRequests, column);
  const action = (column: SQLiteColumn) => qualified(moderationActions, column);
  return db
    .select({ one: sql`1` })
    .from(moderationActions)
    .where(
      sql`${action(moderationActions.action)} = 'takedown' and ${action(moderationActions.subjectType)} = ${request(takedownRequests.subjectType)} and ${action(moderationActions.subjectId)} = ${request(takedownRequests.subjectId)} and ${action(moderationActions.reason)} like '%' || ${removalRequestNotice("")} || ${request(takedownRequests.id)}`,
    );
}

/**
 * The handle of each named kit's author, by kit id, an `IN` list at a
 * time; a kit gone, or an author with no handle yet, is not in it.
 */
async function ownersOf(
  db: Db,
  subjects: readonly (TakedownSubject | undefined)[],
): Promise<Map<string, string>> {
  const entryIds = namedIds(subjects, (subject) => subject.entryId);
  // The author's handle as a column of the kit's own row, by
  // `user_profiles`' primary key.
  const handle = sql<
    string | null
  >`(select ${userProfiles.username} from ${userProfiles} where ${qualified(userProfiles, userProfiles.userId)} = ${qualified(outfitEntries, outfitEntries.userId)})`;
  const kits = await readInChunks(entryIds, (chunk) =>
    db
      .select({ entryId: outfitEntries.id, handle })
      .from(outfitEntries)
      .where(inArray(outfitEntries.id, chunk)),
  );
  return new Map(
    kits.flatMap((kit) =>
      kit.handle === null ? [] : [[kit.entryId, kit.handle]],
    ),
  );
}

/**
 * What Review showed of a request when Block and decline all was pressed
 * on it: whether it was confirmed, and its requester's open set.
 */
export type BlockShown = Readonly<{ isConfirmed: boolean }> & RequesterOpen;

export type BlockResult =
  | {
      readonly status: "blocked";
      readonly declined: number;
      readonly declinedIds: readonly string[];
      /**
      The keys now in `takedown_blocks`: the network's, and the address's only once the request confirmed it.
      */
      readonly keysBlocked: readonly ("email" | "ip")[];
    }
  | { readonly status: "decided" }
  | { readonly status: "not_found" };

/**
 * Block and decline all (design 137), for a request still pending: it is
 * declined with no outcome email, and with it the pending requests that
 * share both its address's key and its network's — none when it has no
 * network key. What each hid is given back, and its author told it was
 * left up. Its network's key goes into
 * `takedown_blocks`, and its address's key only when this request itself
 * was confirmed from its receipt's link, so what they file next is
 * recorded and does nothing.
 *
 * One batch, held to the pressed request still pending when it lands: its
 * decline first, then the others' and the blocks, each only where that
 * decline landed, then the give-backs, so each sees none of these pending
 * on its subject. A request a Take it down was recorded for is declined
 * by none of them. The answer is
 * read back, so it counts what the batch declined.
 *
 * **Held to what the page showed** (`shown`): whether the request was
 * confirmed, which decides whether its address is blocked, and its
 * requester's open set (`RequesterOpen`), which is what the question
 * named. A press after either moved declines and blocks nothing, and is
 * refused as changed, so the page reloads and asks again.
 */
export async function blockAndDeclineAll(
  db: PrimaryCoreDb,
  actorId: string,
  pressed: Readonly<{ requestId: string; shown: BlockShown }>,
  now = nowSeconds(),
): Promise<BlockResult> {
  const request = await firstRowWhere(
    db,
    takedownRequests,
    eq(takedownRequests.id, pressed.requestId),
  );
  if (request === undefined) return { status: "not_found" };
  // A request no longer pending declines nothing below, and so answers
  // `decided` from the read-back.
  const keysBlocked = [
    ...(request.confirmedAt === null ? [] : (["email"] as const)),
    ...(request.ipKey === null ? [] : (["ip"] as const)),
  ];
  const keyOf = {
    email: request.requesterKey ?? requesterKey(request.requesterEmail),
    ip: request.ipKey,
  };
  // A row this block's batch declined.
  const declinedHere = and(
    eq(takedownRequests.status, "declined"),
    eq(takedownRequests.declineReason, BLOCKED_REASON),
    eq(takedownRequests.resolvedAt, now),
    eq(takedownRequests.resolvedBy, actorId),
  );
  // The pressed request declined by this batch's own first statement:
  // what every other statement is held to.
  const pressedOpen = and(eq(takedownRequests.id, request.id), declinedHere);
  // The rest of the open set as it stands; the pressed request's decline
  // is held to the set still being the one the page showed.
  const open = requesterOpenOf(request);
  const asShown = and(
    sql`${open.openCount} = ${pressed.shown.count}`,
    sql`${open.openNewestAt} = ${pressed.shown.newestAt}`,
    pressed.shown.isConfirmed
      ? isNotNull(takedownRequests.confirmedAt)
      : isNull(takedownRequests.confirmedAt),
    noneMovedSince(request, pressed.shown.readAt),
  );
  // The rest of the open set, by its keys as filed. `=` against a
  // missing network key is never true, so with none the pressed request
  // is declined alone.
  const others = await db
    .select()
    .from(takedownRequests)
    .where(
      and(
        ne(takedownRequests.id, request.id),
        eq(takedownRequests.status, "pending"),
        sql`${takedownRequests.requesterKey} = ${request.requesterKey}`,
        sql`${takedownRequests.ipKey} = ${request.ipKey}`,
      ),
    );
  const stillOpen = exists(rowsWhere(db, takedownRequests, pressedOpen));
  const declined = [...others, request];
  const subjects = await requestSubjectsOf(db, declined);
  const named = declined.map((row, index) =>
    takedownSubjectNamed(row, subjects[index]),
  );
  // Each decline also waits on no Take it down recorded for its request.
  const decline = (index: number, also?: SQL) => {
    const row = declined[index] ?? request;
    return db
      .update(takedownRequests)
      .set({
        status: "declined",
        declineReason: BLOCKED_REASON,
        resolvedAt: now,
        resolvedBy: actorId,
      })
      .where(
        and(
          eq(takedownRequests.id, row.id),
          eq(takedownRequests.status, "pending"),
          notTakenDown(row.id, named[index]),
          also,
        ),
      );
  };
  // Each give-back with its author's notice, read before the batch.
  const releases = await Promise.all(
    declined.map((row, index) =>
      releaseHoldWrites(db, { id: row.id, declinedAt: now }, subjects[index]),
    ),
  );
  const giveBacks = releases.flat();
  const block = (kind: "email" | "ip") =>
    // batch-unguarded -- a key already blocked stays blocked, and none is
    // blocked unless the pressed request is still open, as the decline asks
    db
      .insert(takedownBlocks)
      .select(
        db
          // Each value aliased as the column it fills.
          .select({
            key: sql`${keyOf[kind]}`.as(takedownBlocks.key.name),
            kind: sql`${kind}`.as(takedownBlocks.kind.name),
            createdAt: sql`${now}`.as(takedownBlocks.createdAt.name),
            createdBy: sql`${actorId}`.as(takedownBlocks.createdBy.name),
          })
          .from(takedownRequests)
          .where(pressedOpen),
      )
      .onConflictDoNothing();
  await db.batch([
    // batch-unguarded -- the pressed request, declined only while pending with
    // no take-down recorded for it; the declines, blocks and give-backs after
    // it each ask that this one landed, and the read after the batch says which
    // did
    decline(others.length, asShown),
    // batch-unguarded -- each of the requester's other requests is declined
    // only while it is still pending, has no take-down recorded and the pressed
    // one's decline landed (`stillOpen`); one decided in between stays as
    // decided
    ...others.map((_row, index) => decline(index, stillOpen)),
    ...keysBlocked.map((kind) => block(kind)),
    ...giveBacks,
  ]);
  const ids = declined.map((row) => row.id);
  const landed = await readInChunks(ids, (chunk) =>
    columnWhere(
      db,
      takedownRequests,
      takedownRequests.id,
      and(inArray(takedownRequests.id, chunk), declinedHere),
    ),
  );
  const declinedIds = ids.filter((id) => landed.includes(id));
  if (!declinedIds.includes(request.id)) {
    return movedSince(db, request.id, asShown);
  }
  return {
    status: "blocked",
    declined: declinedIds.length,
    declinedIds,
    keysBlocked,
  };
}

/**
 * Why a block whose pressed request did not decline acted on nothing: the
 * request is still pending but no longer as the page showed it (refused,
 * so the page reloads), or a decision settled it first.
 */
async function movedSince(
  db: Db,
  requestId: string,
  asShown: SQL | undefined,
): Promise<BlockResult> {
  const moved = await columnWhere(
    db,
    takedownRequests,
    takedownRequests.id,
    and(
      eq(takedownRequests.id, requestId),
      eq(takedownRequests.status, "pending"),
      sql`not ${asShown}`,
    ),
  );
  if (moved.length > 0) throw changedSinceLoaded();
  return { status: "decided" };
}

/**
 * No Take it down recorded for the request: an audit row on the subject
 * it names (`takedownSubjectNamed`) whose reason carries the request's
 * notice (`removalRequestNotice`). Always true of a request naming
 * nothing of ours.
 */
function notTakenDown(
  requestId: string,
  subject: ReturnType<typeof takedownSubjectNamed>,
): SQL | undefined {
  if (subject === undefined) return undefined;
  return sql`not exists (select 1 from ${moderationActions} where ${and(
    eq(moderationActions.action, "takedown"),
    eq(moderationActions.subjectType, subject.subjectType),
    eq(moderationActions.subjectId, subject.subjectId),
    like(moderationActions.reason, `%${removalRequestNotice(requestId)}`),
  )})`;
}

/**
The reason a request recorded when its confirm link lapsed unpressed; no email carries it.
*/
const LAPSED_REASON = "Not confirmed";
