/**
 * An operator's decision on a `/takedown` request (design 136, decision
 * D-117): take the subject down, or decline with a reason, and tell the
 * requester either way. A Decline gives back what the request hid.
 *
 * Here rather than in `safety`, which records the request, because taking
 * a kit or photo down is `moderateContent`'s, and `feed` owns that.
 *
 * **Retry-safe from any point** (law 1). The takedown goes first: a
 * decision that dies after it leaves the request pending, and the retry's
 * takedown finds the subject gone and answers `already_removed`. Then the
 * request's claim and the requester's email are one batch, the email
 * written only where the claim landed, so the requester is told exactly
 * once and never about a decision that did not happen (law 8c).
 *
 * **Held to the request, both ways.** The takedown's batch holds to the
 * request still pending as it lands, and a Decline's claim to no takedown
 * recorded for this request, so of two opposite decisions sent together
 * only one acts. Each answers `decided` only where its own claim landed.
 *
 * **Held to what the page showed.** Both hold to the request still as
 * the page showed it (its hold and whether it was confirmed): a press
 * from before a confirm, a block or the valve acts on nothing and is
 * refused as changed, so the page reloads and the operator decides again
 * on what is there now.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, like, notExists, or, sql, type SQL } from "drizzle-orm";

import { moderationActions, takedownRequests } from "../../../db/schema-core";
import {
  removalRequestNotice,
  takedownSubjectNamed,
} from "../../../lib/contracts/takedown";
import type { PurgeTags } from "../../../lib/cache-tags";
import type { HoldState } from "../../../lib/contracts/hold-states";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { firstColumnWhere, firstRowWhere } from "../../../lib/sql/keyed-read";
import { emailDebt } from "../../email";
import { outboxInsertWhere, oweOutbox } from "../../ops/outbox";
import { purgePublicPages } from "../../ops/public-web";
import { captureException } from "../../ops/sentry";
import {
  lapsedBySweep,
  releaseHoldWrites,
  requestDecidedWrite,
  requestSubjectOf,
  stillPendingHold,
} from "../../safety/takedowns";
import { moderateContent } from "./moderation";
import { Uncounted } from "../../ops/limits";

type Db = Parameters<typeof moderateContent>[0];

/**
 * What the operator decided. `reason` is a decline's; the server input
 * (`removalDecisionInput`) requires it there and allows it nowhere else.
 * `shown` is the request as the page showed it, which the decision is
 * held to. `idempotencyKey` is a removal's (law 8b): the id of the
 * takedown it records, so a repeat of the press knows its own.
 */
export interface RemovalDecision {
  readonly outcome: "removed" | "declined";
  readonly reason?: string | undefined;
  readonly idempotencyKey?: string | undefined;
  readonly shown: Readonly<{
    holdState?: HoldState | undefined;
    isConfirmed: boolean;
  }>;
}

export type RemovalDecisionResult = "decided" | "already_decided" | "not_found";

export async function decideRemovalRequest(
  db: PrimaryCoreDb,
  actorId: string,
  requestId: string,
  decision: RemovalDecision,
  now = nowSeconds(),
  purge: PurgeTags = purgePublicPages(new Uncounted("operator")),
): Promise<RemovalDecisionResult> {
  const request = await firstRowWhere(
    db,
    takedownRequests,
    eq(takedownRequests.id, requestId),
  );
  if (request === undefined) return "not_found";
  const asShown = asShownSql(decision.shown);
  const claim = {
    actorId,
    outcome: decision.outcome,
    reason: decision.reason,
    now,
    asShown,
  };
  // A request no longer pending takes nothing down (the takedown is held
  // to it) and is claimed by nothing, so it answers `already_decided`.
  // The subject is read from the request as filed, the way Review shows
  // it: a link that is not ours names nothing to take down.
  const subject = await requestSubjectOf(db, request);
  const tookDown =
    decision.outcome === "removed"
      ? await removalOf(db, {
          requestId: request.id,
          subject,
          actorId,
          asShown,
          actionId: decision.idempotencyKey,
          purge,
        })
      : undefined;
  if (tookDown === "refused") return answerOf(db, request.id, claim);
  const { reason } = decision;
  // The row as this decision leaves it: only then is the email owed.
  const decided = sql`${takedownRequests.id} = ${request.id} and ${leftAsDecided(claim)}`;
  // A Decline of a subject of ours also waits on no takedown recorded for
  // this request: one whose claim is still to land.
  const named = takedownSubjectNamed(request, subject);
  // Once this press's own takedown is on record, the request was as the
  // page showed it when it landed: what moved since is no reason to leave
  // the decision untold, the lapse sweep's decline included.
  const isOwnTakedown = tookDown === "here";
  const pending = eq(takedownRequests.status, "pending");
  const claimable = and(
    eq(takedownRequests.id, request.id),
    isOwnTakedown ? or(pending, lapsedBySweep()) : pending,
    isOwnTakedown ? undefined : asShown,
    named !== undefined && decision.outcome === "declined"
      ? notExists(takenDownFor(db, request.id, named))
      : undefined,
  );
  const told = emailDebt(
    new Uncounted("operator"),
    {
      to: { address: request.requesterEmail },
      template: {
        kind: "removal_request_decided",
        outcome: decision.outcome,
        reason,
      },
    },
    { dedupeKey: `removal_request_decided:${request.id}` },
  );
  const giveBack = await releaseHoldWrites(
    db,
    { id: request.id, declinedAt: now },
    subject,
  );
  await db.batch([
    // batch-unguarded -- a request another decision settled first is not
    // claimed here; the email and the give-back after it each ask that this
    // very decision landed (`decided`), and the answer is read back from the
    // row
    requestDecidedWrite(db, { ...decision, now, actorId }, claimable),
    outboxInsertWhere(
      db,
      oweOutbox(told),
      { table: takedownRequests, where: decided },
      now,
    ),
    // A Decline gives back what the request hid (round 35 #58e), and tells
    // its author it was left up (R-163), in the claim's batch and only
    // where the claim landed. Owed on every decision about a subject of
    // ours: the give-back moves a subject only when this request is the
    // one just *declined*, so after a removal it matches nothing — the
    // outcome needs no second check here.
    ...giveBack,
  ]);
  // A repeat of this press, its own takedown on record, finds the claim
  // its first attempt landed in an earlier second: decided all the same.
  return answerOf(
    db,
    request.id,
    isOwnTakedown ? { ...claim, now: undefined } : claim,
  );
}

/**
 * A removal's takedown (`takeDownAsShown`), for a subject that still
 * resolves from the request: a repeat goes through the takedown too,
 * which answers it from its record and runs its purge again. For one
 * that no longer resolves, this press's own takedown on record, by its
 * key and the request's notice: a first attempt that ended after its
 * takedown may have deleted it, and a photo named by its public link then
 * names nothing.
 */
async function removalOf(
  db: Db,
  press: Readonly<{
    requestId: string;
    subject: Awaited<ReturnType<typeof requestSubjectOf>>;
    actorId: string;
    asShown: SQL;
    actionId: string | undefined;
    purge: PurgeTags;
  }>,
): Promise<TookDown> {
  const { subject } = press;
  return subject === undefined
    ? ownRecord(db, press)
    : takeDownAsShown(db, { ...press, subject });
}

/**
 * What a press did to its subject: refused by the request having moved
 * since the page read it (`refused`), its own takedown on record (`here`),
 * or neither (`undefined`): a Decline, a press under no key, or one whose
 * key another press's takedown never carried.
 */
type TookDown = "refused" | "here" | undefined;

/**
`here` when the takedown a press's key names is on record, for its request.
*/
async function ownRecord(
  db: Db,
  press: Readonly<{ requestId: string; actionId: string | undefined }>,
): Promise<TookDown> {
  return (await isOnRecord(db, press.requestId, press.actionId))
    ? "here"
    : undefined;
}

/**
 * Whether the takedown a press's key names is on record, carrying the
 * request's notice.
 */
async function isOnRecord(
  db: Db,
  requestId: string,
  actionId: string | undefined,
): Promise<boolean> {
  if (actionId === undefined) return false;
  const notice = removalRequestNotice(requestId);
  const recorded = await firstColumnWhere(
    db,
    moderationActions,
    moderationActions.id,
    and(
      eq(moderationActions.id, actionId),
      eq(moderationActions.action, "takedown"),
      like(moderationActions.reason, `%${notice}`),
    ),
  );
  return recorded !== undefined;
}

/**
 * A removal's takedown, held to the request still pending and as the page
 * showed it as it lands (`stillPendingHold`): `refused` when it was not,
 * and otherwise whether this press's own takedown is on record (`here`),
 * by the key it was sent with, a repeat's included. Another press's
 * takedown of the subject is not this one's (`undefined`).
 */
async function takeDownAsShown(
  db: Db,
  press: Readonly<{
    requestId: string;
    subject: NonNullable<Awaited<ReturnType<typeof requestSubjectOf>>>;
    actorId: string;
    asShown: SQL;
    actionId: string | undefined;
    purge: PurgeTags;
  }>,
): Promise<TookDown> {
  const heldTo = stillPendingHold(db, press.requestId, press.asShown);
  try {
    await moderateContent(
      db,
      {
        actorId: press.actorId,
        action: "takedown",
        subjectType: press.subject.subjectType,
        subjectId: press.subject.subjectId,
        reason: "intimate",
        notice: removalRequestNotice(press.requestId),
        heldTo,
        actionId: press.actionId,
      },
      captureException,
      press.purge,
    );
  } catch (error: unknown) {
    if (heldTo.refused(error)) return "refused";
    throw error;
  }
  return ownRecord(db, press);
}

/**
The request still as the page showed it: its hold, and whether it was confirmed.
*/
function asShownSql(shown: RemovalDecision["shown"]) {
  const unset = sql`null`;
  const confirmed = shown.isConfirmed ? sql`not null` : unset;
  return sql`(${takedownRequests.holdState} is ${shown.holdState ?? unset} and ${takedownRequests.confirmedAt} is ${confirmed})`;
}

/**
 * A takedown this request's Take it down recorded: its audit row, on the
 * request's subject, carrying the request's notice.
 */
function takenDownFor(
  db: Db,
  requestId: string,
  subject: NonNullable<ReturnType<typeof takedownSubjectNamed>>,
) {
  const notice = removalRequestNotice(requestId);
  return db
    .select({ one: sql`1` })
    .from(moderationActions)
    .where(
      and(
        eq(moderationActions.action, "takedown"),
        eq(moderationActions.subjectType, subject.subjectType),
        eq(moderationActions.subjectId, subject.subjectId),
        like(moderationActions.reason, `%${notice}`),
      ),
    );
}

/**
What a decision writes on the request it claims.
*/
type Claim = Readonly<{
  actorId: string;
  outcome: RemovalDecision["outcome"];
  reason: string | undefined;
  now: number;
}>;

/**
The claim an answer reads back: in any second, for a press's repeat.
*/
type Answered = Omit<Claim, "now"> & Readonly<{ now: number | undefined }>;

/**
 * The request as this decision leaves it: its outcome, second and
 * operator, and its reason, none for a removal. A Block by the same
 * operator in the same second declines with its own reason, so it is not
 * mistaken for a Decline whose claim it beat. With no second, in any.
 */
function leftAsDecided(claim: Answered): SQL {
  const reason = claim.reason ?? sql`null`;
  const second =
    claim.now === undefined
      ? sql`1`
      : sql`${takedownRequests.resolvedAt} = ${claim.now}`;
  return sql`${takedownRequests.status} = ${claim.outcome} and ${second} and ${takedownRequests.resolvedBy} = ${claim.actorId} and ${takedownRequests.declineReason} is ${reason}`;
}

/**
 * The decision's answer, read back from the request: `decided` where this
 * very decision's claim landed; refused where the request is still
 * pending but no longer as the page showed it, so the page reloads; and
 * otherwise `already_decided`, another decision having settled it first.
 * A request gone since it was read is not found.
 */
async function answerOf(
  db: Db,
  requestId: string,
  claim: Answered & Readonly<{ asShown: SQL }>,
): Promise<RemovalDecisionResult> {
  const [row] = await db
    .select({
      isClaimedHere: sql<number>`(${leftAsDecided(claim)})`,
      hasMoved: sql<number>`(${takedownRequests.status} = 'pending' and not ${claim.asShown})`,
    })
    .from(takedownRequests)
    .where(eq(takedownRequests.id, requestId));
  if (row === undefined) return "not_found";
  if (row.hasMoved === 1) throw changedSinceLoaded();
  return row.isClaimedHere === 1 ? "decided" : "already_decided";
}
