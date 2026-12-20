/**
 * The fixed-window counts in `rate_limits`: how often one address is sent
 * one kind of link ("That's 5 links this hour. You can send another at
 * {time}.", round 26 #11), how often a visitor fills a public form, and
 * the counts that are not sends (a runner's email changes, enrichment's
 * spend; design 221; email sign-in's tries per address).
 *
 * A send is counted per address whatever the address is: see
 * `rate_limits` for why an unknown address is counted too.
 */
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { rateLimits } from "../../../db/schema-core";
import { SIGN_IN_TRIES, SIGN_IN_WINDOW_S } from "../../../lib/contracts/access";
import { API_TOKENS_MADE_PER_DAY } from "../../../lib/contracts/api-tokens";
import { EMAIL_SENDS_PER_HOUR } from "../../../lib/contracts/email";
import {
  HANDLE_CLAIMS_PER_HOUR,
  RATE_LIMIT_KINDS_BY_SUBJECT,
} from "../../../lib/contracts/rate-limits";
import type {
  RateLimitKind,
  SendLimitKind,
} from "../../../lib/contracts/rate-limits";
import { nowSeconds } from "../../../lib/now";
import { PHOTO_UPLOADS_PER_DAY } from "../../../lib/photo-constraints";
import { visitorAddress } from "../../../lib/visitor-address";
import { deleteInBatches } from "../../../lib/sql/batched-delete";
import { rowWhere } from "../../../lib/sql/row-where";
import {
  windowedCountSet,
  windowedCountUntil,
  windowedCountWithin,
} from "../../../lib/sql/window-count";

type Db = ReturnType<typeof drizzle>;

export const SENDS_PER_WINDOW = EMAIL_SENDS_PER_HOUR;
export const SEND_WINDOW_S = 60 * 60;

export type SendClaim =
  | { readonly isAllowed: true }
  | {
      readonly isAllowed: false;
      /**
      When the next one may go, in epoch seconds.
      */
      readonly until: number;
    };

/**
A send's subject: the address or IP, lowercased, so a case is not a fresh count.
*/
function sendSubject(address: string): string {
  return address.toLowerCase();
}

const visitorKinds: ReadonlySet<RateLimitKind> = new Set(
  RATE_LIMIT_KINDS_BY_SUBJECT.visitor,
);

/**
 * The key a count is kept under: a visitor's IP by its network
 * (`visitorAddress`, SA-M11), any other subject as given.
 */
function keyOf(kind: RateLimitKind, subject: string): string {
  return visitorKinds.has(kind) ? visitorAddress(subject) : subject;
}

/**
 * Forget an address's counters (ACC-9): a deleted account's address is
 * not kept, even as the subject of an hour's count. Every kind counted by
 * address, in one statement, for the purge's batch; each kind is a
 * primary-key probe.
 */
export function forgetSendLimits(db: Db, address: string) {
  const addressKinds = inArray(rateLimits.kind, [
    ...RATE_LIMIT_KINDS_BY_SUBJECT.address,
  ]);
  const ofAddress = eq(rateLimits.subject, sendSubject(address));
  return db.delete(rateLimits).where(and(addressKinds, ofAddress));
}

/**
 * Forget one count, for the purge: a deleted runner's id is not kept as
 * the subject of their change or enrichment count.
 */
export function forgetRateLimit(db: Db, kind: RateLimitKind, subject: string) {
  return db
    .delete(rateLimits)
    .where(and(eq(rateLimits.kind, kind), eq(rateLimits.subject, subject)));
}

/**
 * How long a count is kept after its window ends: a day, then the hourly
 * sweep deletes it (`sweepRateLimits`).
 */
const RATE_LIMIT_KEPT_S = 24 * 60 * 60;

/**
 * How long a `sign-in` or `verify` count is kept after its window ends:
 * fifteen minutes. Every other kind keeps the day.
 */
export const SHORT_KEPT_S = 15 * 60;

/**
The most counts one statement of the sweep deletes.
*/
export const RATE_LIMIT_SWEEP_BATCH = 10_000;

/**
 * The most statements one sweep sends, across its rules: with
 * `RATE_LIMIT_SWEEP_BATCH`, up to a million counts an hourly firing. A
 * backlog larger than this is worked down over later firings. A number the
 * owner can retune.
 */
export const RATE_LIMIT_SWEEP_PASSES = 100;

/**
 * What the sweep deletes, one condition a rule, each served by an index:
 * any count whose window started more than an hour and a day ago, a
 * `sign-in` count once its window and `SHORT_KEPT_S` are past, and a
 * `verify` count once its hour and `SHORT_KEPT_S` are past.
 */
export function rateLimitSweepRules(now: number): readonly SQL[] {
  const ofKindBefore = (kind: RateLimitKind, cutoff: number) =>
    sql`${rateLimits.kind} = ${kind} and ${rateLimits.windowStartedAt} < ${cutoff}`;
  return [
    lt(rateLimits.windowStartedAt, now - SEND_WINDOW_S - RATE_LIMIT_KEPT_S),
    ofKindBefore("sign-in", now - SIGN_IN_WINDOW_S - SHORT_KEPT_S),
    ofKindBefore("verify", now - SEND_WINDOW_S - SHORT_KEPT_S),
  ];
}

/**
 * Delete the counts `rateLimitSweepRules` names, kept for nothing once
 * their window is over.
 *
 * **Nothing reads such a row but to start it over.** Every write is
 * `countRate`'s upsert, whose `windowedCountSet` restarts an ended window
 * at one — exactly the row an insert makes once this one is gone.
 * `limitAllowed` reads the row its count just wrote in the same batch,
 * never an old one; the forgets only delete. So the sweep cannot change a
 * verdict, and the margin is there only so a row is never deleted near
 * the moment it could still count.
 *
 * **In batches of `batch`**, by `rowid` (the table has no id column), one
 * statement each, until a statement deletes fewer, and at most `passes`
 * statements a call across every rule, so one call always ends inside
 * D1's time for a query and a backlog is worked down over firings.
 *
 * Re-runnable (law 1): a second pass finds nothing past the cutoff.
 */
export async function sweepRateLimits(
  db: Db,
  now = nowSeconds(),
  batch = RATE_LIMIT_SWEEP_BATCH,
  passes = RATE_LIMIT_SWEEP_PASSES,
): Promise<void> {
  let sent = 0;
  for (const rule of rateLimitSweepRules(now)) {
    sent += await deleteInBatches(
      async () => {
        const some = db
          .select({ rowid: sql`rowid` })
          .from(rateLimits)
          .where(rule)
          .limit(batch);
        const result = await db
          .delete(rateLimits)
          .where(inArray(sql`rowid`, some));
        return result.meta.changes;
      },
      batch,
      passes - sent,
    );
  }
}

/**
 * Count one send — the statement, unsent, so a caller can put it in a
 * `db.batch()` with the write it allows. `sendClaimOf` reads its
 * answer.
 */
export function countSend(
  db: Db,
  kind: SendLimitKind,
  address: string,
  now = nowSeconds(),
) {
  return countRate(db, kind, sendSubject(address), SEND_WINDOW_S, now);
}

/**
 * Count one of any kind, for a window `windowS` long.
 *
 * **One statement** (`windowedCountSet`), so two requests at once cannot
 * both read four and both send a sixth. An ended window starts over at
 * one. The count keeps climbing past the limit, which changes nothing — a
 * refused request is still refused until the window ends.
 *
 * With `onlyIf`, it counts only where that holds as the statement runs,
 * for a batch whose counted write is itself held to a condition.
 */
function countRate(
  db: Db,
  kind: RateLimitKind,
  subject: string,
  windowS: number,
  now: number,
  onlyIf?: SQL,
) {
  const row = { kind, subject: keyOf(kind, subject), windowStartedAt: now };
  const first = { ...row, count: 1 };
  const next = windowedCountSet(
    { startedAt: rateLimits.windowStartedAt, count: rateLimits.count },
    now,
    windowS,
  );
  const insert = db.insert(rateLimits);
  const counted =
    onlyIf === undefined
      ? insert.values(first)
      : insert.select(rowWhere(rateLimits, first, onlyIf));
  return counted
    .onConflictDoUpdate({
      target: [rateLimits.kind, rateLimits.subject],
      set: { windowStartedAt: next.startedAt, count: next.count },
    })
    .returning({
      startedAt: rateLimits.windowStartedAt,
      count: rateLimits.count,
    });
}

/**
 * The key that mints a `Counted`. Not exported: only this file counts,
 * so only this file can say a call was counted.
 */
const MINT: unique symbol = Symbol("counted");

/**
 * Proof that one call of `kind` was counted in `rate_limits` and was
 * within its limit: what a counted sink takes, so a call that skips the
 * count does not compile, and one handed a forged object throws. Each
 * claim below mints one when it allows.
 *
 * It proves a count was made and allowed, not that it was made for the
 * right subject, nor that the limit is the right number.
 */
export class Counted<K extends RateLimitKind> {
  #isSpent = false;
  readonly kind: K;

  constructor(mint: typeof MINT, kind: K) {
    if (mint !== MINT) throw new TypeError("Only the rate limiter counts");
    this.kind = kind;
  }

  /**
   * Spend it on the call it counted. One count is one call, so a second
   * spend throws, and so does one under another kind.
   */
  spend(kind: K): void {
    if (kind !== this.kind) {
      throw new TypeError(`A ${this.kind} count spent as ${kind}`);
    }
    if (this.#isSpent) throw new TypeError(`A ${this.kind} count spent twice`);
    this.#isSpent = true;
  }
}

/**
 * Why a call to a counted sink needs no count: it runs on a schedule
 * ("cron"), an operator starts it ("operator"), only the owner can reach
 * it ("owner only"), it costs nothing and reveals nothing ("free"), it
 * follows a write that can land only once, which its caller names
 * ("claimed"), this deployment does not limit ("limits off"), or the
 * count failed to answer and the sink fails open ("count unavailable",
 * reported where it failed).
 */
const UNCOUNTED_REASONS = [
  "cron",
  "operator",
  "owner only",
  "free",
  "claimed",
  "limits off",
  "count unavailable",
] as const;

export type UncountedReason = (typeof UNCOUNTED_REASONS)[number];

/**
 * Whether this deployment limits, as its origin says: an https origin is
 * a real deployment and limits; local dev and CI, on plain http, do not
 * (auth's `deploymentPosture` returns it as `limits`, beside the cookie
 * posture the same origin decides). A class, so the only way to have one
 * is from an origin: a written-out `{ isLimited: false }` is not one,
 * and neither is a boolean carried in from elsewhere. It is what lets a
 * call go uncounted because the limits are off.
 */
export class LimitsPosture {
  static ofOrigin(origin: string | undefined): LimitsPosture {
    return new LimitsPosture(origin?.startsWith("https://") === true);
  }

  /**
  Never set: it is what keeps a look-alike object from being one.
  */
  declare protected readonly posture: never;

  private constructor(readonly isLimited: boolean) {}
}

/**
 * A call that a counted sink takes without a count, saying why. Anyone
 * may make one; its reason is one of a closed few, read where it is made,
 * and typed, so a sink can name the reasons it takes. "limits off" takes
 * the deployment's posture too, and is refused where the deployment
 * limits.
 */
export class Uncounted<R extends UncountedReason = UncountedReason> {
  readonly reason: R;

  constructor(
    reason: R,
    ...posture: R extends "limits off" ? [posture: LimitsPosture] : []
  ) {
    if (!UNCOUNTED_REASONS.includes(reason)) {
      throw new TypeError(`Not a reason to skip a count: ${reason}`);
    }
    const [given] = posture;
    // Object.is, not `!given.isLimited`: a posture made from the prototype
    // has no isLimited at all (undefined), and only a posture that says
    // false is off.
    const isOff =
      given instanceof LimitsPosture && Object.is(given.isLimited, false);
    if (reason === "limits off" && !isOff) {
      throw new TypeError("This deployment limits: count the call");
    }
    this.reason = reason;
  }
}

/**
What a counted sink takes: a count of its kind, or a reason it needs none.
*/
export type Receipt<K extends RateLimitKind> = Counted<K> | Uncounted;

/**
 * The receipt a sink takes when it names what bounds it: a count kind, as
 * that kind's count; a reason, as an uncounted call giving that reason.
 * A name that is neither takes nothing.
 */
export type ReceiptFor<C extends string> = C extends RateLimitKind
  ? Counted<C>
  : C extends UncountedReason
    ? Uncounted<C>
    : never;

/**
 * Hold a sink to being handed a receipt, for one that takes it without
 * spending it: one count may cover more than one call (a report alerts
 * every operator). The types say which receipt; this refuses anything that
 * is not one.
 */
export function checkReceipt(receipt: unknown): void {
  if (receipt instanceof Counted || receipt instanceof Uncounted) return;
  throw new TypeError("Not a receipt");
}

/**
 * Spend a receipt on one call of `kind`, as the sink makes it. A
 * look-alike is refused first: `Uncounted` has only its reason to show,
 * so a written-out `{ reason: "cron" }` has its type.
 */
export function spendReceipt<K extends RateLimitKind>(
  receipt: Receipt<K>,
  kind: K,
): void {
  checkReceipt(receipt);
  if (receipt instanceof Counted) receipt.spend(kind);
}

/**
A claim that allowed, with its receipt; or the refusal and when it ends.
*/
export type CountedClaim<K extends RateLimitKind> =
  | Extract<SendClaim, { isAllowed: false }>
  | { readonly isAllowed: true; readonly receipt: Counted<K> };

/**
 * Count one of `kind`, and hand back its receipt when it is within
 * `limit` for a window up to a day long, or nothing when it is not.
 */
export async function countWithin<K extends RateLimitKind>(
  db: Db,
  kind: K,
  subject: string,
  limit: number,
  windowS: number,
  now = nowSeconds(),
): Promise<Counted<K> | undefined> {
  const claim = claimOf(
    kind,
    await countRate(db, kind, subject, windowS, now),
    limit,
    windowS,
  );
  return claim.isAllowed ? claim.receipt : undefined;
}

/**
 * Count one, and say whether it is within `limit` for a window up to a
 * day long (enrichment's spend, design 221).
 */
export async function isWithinRateLimit(
  db: Db,
  kind: RateLimitKind,
  subject: string,
  limit: number,
  windowS: number,
  now = nowSeconds(),
): Promise<boolean> {
  return (
    (await countWithin(db, kind, subject, limit, windowS, now)) !== undefined
  );
}

type CountRows = readonly Readonly<{ startedAt: number; count: number }>[];

function verdictOf(rows: CountRows, limit: number, windowS: number): SendClaim {
  const until = windowedCountUntil(rows, limit, windowS);
  return until === undefined
    ? { isAllowed: true }
    : { isAllowed: false, until };
}

function claimOf<K extends RateLimitKind>(
  kind: K,
  rows: CountRows,
  limit: number,
  windowS: number,
): CountedClaim<K> {
  const verdict = verdictOf(rows, limit, windowS);
  return verdict.isAllowed
    ? { isAllowed: true, receipt: new Counted(MINT, kind) }
    : verdict;
}

/**
 * Count one of any kind, and say whether it is within `limit` and, when it
 * is not, when the window ends: for a refusal the runner or visitor is
 * told about ("You can try again at {time}").
 */
export async function claimRateLimit<K extends RateLimitKind>(
  db: Db,
  kind: K,
  subject: string,
  limit: number,
  windowS: number,
  now = nowSeconds(),
): Promise<CountedClaim<K>> {
  return claimOf(
    kind,
    await countRate(db, kind, subject, windowS, now),
    limit,
    windowS,
  );
}

/**
What `countSend` returned, as the answer.
*/
export function sendClaimOf(rows: CountRows): SendClaim {
  return verdictOf(rows, SENDS_PER_WINDOW, SEND_WINDOW_S);
}

/**
Count one send, and say whether it may go.
*/
export async function claimEmailSend<K extends SendLimitKind>(
  db: Db,
  kind: K,
  address: string,
  now = nowSeconds(),
): Promise<CountedClaim<K>> {
  return claimOf(
    kind,
    await countSend(db, kind, address, now),
    SENDS_PER_WINDOW,
    SEND_WINDOW_S,
  );
}

/**
 * Count one of a runner's email-change requests, five an hour whatever
 * addresses they name, and say whether it may go.
 */
export async function claimRunnerChange(
  db: Db,
  userId: string,
  now = nowSeconds(),
): Promise<CountedClaim<"change-runner">> {
  return claimOf(
    "change-runner",
    await countRate(db, "change-runner", userId, SEND_WINDOW_S, now),
    SENDS_PER_WINDOW,
    SEND_WINDOW_S,
  );
}

/**
 * Count one email sign-in for the typed address, and say whether it may
 * be tried: `SIGN_IN_TRIES` in `SIGN_IN_WINDOW_S`, the address lowercased
 * as Better Auth looks it up.
 */
export async function claimSignInTry(
  db: Db,
  address: string,
  now = nowSeconds(),
): Promise<CountedClaim<"sign-in">> {
  return claimRateLimit(
    db,
    "sign-in",
    sendSubject(address),
    SIGN_IN_TRIES,
    SIGN_IN_WINDOW_S,
    now,
  );
}

/**
 * How many times one visitor may press Resend in an hour, whatever
 * addresses they name (SA-M12; owner, 2026-11-16).
 */
export const RESENDS_PER_VISITOR_PER_HOUR = 10;

/**
 * How many `/takedown` receipts one address may be sent in an hour,
 * whoever files the requests (SA-M11; owner, 2026-11-16).
 */
export const TAKEDOWN_RECEIPTS_PER_HOUR = 5;

/**
 * How many "delete scheduled" emails one runner may be owed in a day;
 * past it a deletion is still scheduled, with no email (owner,
 * 2026-11-21).
 */
export const DELETION_NOTICES_PER_DAY = 3;

/**
 * How many confirmed asks one address's access request takes in a day;
 * past it a confirm changes nothing and answers the same receipt (owner,
 * 2026-11-21).
 */
export const ACCESS_ASKS_PER_ADDRESS_PER_DAY = 3;

/**
 * How many confirm links Au5's asks may send one address in a day,
 * whoever asks: the same three a day the address's confirmed asks take.
 * Past it the ask writes nothing, sends nothing, and answers the same.
 */
export const ACCESS_CONFIRMS_PER_ADDRESS_PER_DAY =
  ACCESS_ASKS_PER_ADDRESS_PER_DAY;

/**
 * How many busy-hour alerts one operator is owed in an hour, counted from
 * the first: the first request the valve quiets alerts, and those it
 * quiets in the hour after wait for the Desk.
 */
export const TAKEDOWN_VALVE_ALERTS_PER_HOUR = 1;

/**
 * How many Google sign-ins may start in an hour, across everyone; past it
 * Continue with Google is refused before Better Auth writes its state row
 * (owner, 2026-11-21).
 */
export const GOOGLE_STARTS_PER_HOUR = 500;

/**
 * How many new shared brand or product rows one runner's saves may make
 * in a day, one count a row; past it a garment saves with what was typed
 * and no shared row (owner, 2026-11-23; a number the owner can retune).
 */
export const NEW_SHARED_ROWS_PER_RUNNER_PER_DAY = 50;

const DAY_S = 24 * 60 * 60;

/**
 * The counts a caller claims by kind alone, each with its limit and its
 * window: Resend per visitor (its IP), a runner's photo uploads (their
 * id), `/takedown`'s receipts per address (lowercased, as the request
 * is), a runner's "delete scheduled" emails (their id), Au5's
 * confirmed asks and confirm links per address (lowercased), the
 * Google sign-ins started across everyone (`GLOBAL_SUBJECT`), the
 * shared brand and product rows a runner's saves make (their id), a
 * runner's handle claims (their id), the read tokens a runner makes
 * (their id), and the busy-hour alerts an operator is owed (their id).
 */
const LIMIT_OF = {
  "resend-visitor": {
    limit: RESENDS_PER_VISITOR_PER_HOUR,
    windowS: SEND_WINDOW_S,
  },
  "photo-runner": { limit: PHOTO_UPLOADS_PER_DAY, windowS: DAY_S },
  "takedown-to": { limit: TAKEDOWN_RECEIPTS_PER_HOUR, windowS: SEND_WINDOW_S },
  "deletion-notice": { limit: DELETION_NOTICES_PER_DAY, windowS: DAY_S },
  "access-to": { limit: ACCESS_ASKS_PER_ADDRESS_PER_DAY, windowS: DAY_S },
  "access-confirm-to": {
    limit: ACCESS_CONFIRMS_PER_ADDRESS_PER_DAY,
    windowS: DAY_S,
  },
  "google-start": { limit: GOOGLE_STARTS_PER_HOUR, windowS: SEND_WINDOW_S },
  "shared-row-runner": {
    limit: NEW_SHARED_ROWS_PER_RUNNER_PER_DAY,
    windowS: DAY_S,
  },
  "handle-runner": { limit: HANDLE_CLAIMS_PER_HOUR, windowS: SEND_WINDOW_S },
  "api-token-runner": { limit: API_TOKENS_MADE_PER_DAY, windowS: DAY_S },
  "takedown-valve": {
    limit: TAKEDOWN_VALVE_ALERTS_PER_HOUR,
    windowS: SEND_WINDOW_S,
  },
} as const satisfies Partial<
  Record<RateLimitKind, Readonly<{ limit: number; windowS: number }>>
>;

export type LimitedKind = keyof typeof LIMIT_OF;

/**
Count one of `kind` for `subject`, and say whether it may go.
*/
export async function claimLimit<K extends LimitedKind>(
  db: Db,
  kind: K,
  subject: string,
  now = nowSeconds(),
): Promise<CountedClaim<K>> {
  const { limit, windowS } = LIMIT_OF[kind];
  return claimRateLimit(db, kind, subject, limit, windowS, now);
}

/**
 * Count one of `kind` for `subject` — the statement, unsent, for a
 * `db.batch()` with the write it allows (`limitAllowed`); `limitClaimOf`
 * reads its answer.
 */
export function countLimit(
  db: Db,
  kind: LimitedKind,
  subject: string,
  now = nowSeconds(),
) {
  return countRate(db, kind, subject, LIMIT_OF[kind].windowS, now);
}

/**
 * What `countLimit` returned, as the answer. A verdict only: a count made
 * in a batch mints no receipt, so reading its rows twice cannot pay for
 * two calls.
 */
export function limitClaimOf(kind: LimitedKind, rows: CountRows): SendClaim {
  const { limit, windowS } = LIMIT_OF[kind];
  return verdictOf(rows, limit, windowS);
}

/**
 * `limitClaimOf`'s verdict as SQL, for a write in the batch after
 * `countLimit`: true while the count it just made is within the limit.
 */
export function limitAllowed(kind: LimitedKind, subject: string): SQL {
  return sql`EXISTS (SELECT 1 FROM ${rateLimits} WHERE ${rateLimits.kind} = ${kind} AND ${rateLimits.subject} = ${keyOf(kind, subject)} AND ${windowedCountWithin(rateLimits.count, LIMIT_OF[kind].limit)})`;
}

/**
 * A count made inside the batch it allows: its statement (`count`), the
 * guard the batch's writes take after it (`allowed`), and the receipt a
 * counted sink in that batch takes.
 *
 * The receipt exists before the batch runs, so it proves less than a
 * claim's: that the count and its guard were built together, not that
 * the count was within the limit (the guard decides that, in the batch),
 * nor that both went into the batch (a held builder sends nothing).
 */
export function countInBatch<K extends LimitedKind>(
  db: Db,
  kind: K,
  subject: string,
  now = nowSeconds(),
): Readonly<{
  count: ReturnType<typeof countLimit>;
  allowed: SQL;
  receipt: Counted<K>;
}> {
  return {
    count: countLimit(db, kind, subject, now),
    allowed: limitAllowed(kind, subject),
    receipt: new Counted(MINT, kind),
  };
}

/**
 * `countInBatch`, counting only where `onlyIf` holds as the count runs:
 * for a counted write held to that condition too, so a batch where it
 * does not hold spends none of the window.
 */
export function countInBatchWhere<K extends LimitedKind>(
  db: Db,
  kind: K,
  subject: string,
  onlyIf: SQL,
  now = nowSeconds(),
): ReturnType<typeof countInBatch<K>> {
  return {
    count: countRate(db, kind, subject, LIMIT_OF[kind].windowS, now, onlyIf),
    allowed: limitAllowed(kind, subject),
    receipt: new Counted(MINT, kind),
  };
}

/**
A sign-in that worked: the address's tries start again from none.
*/
export function forgetSignInTries(db: Db, address: string) {
  return forgetRateLimit(db, "sign-in", sendSubject(address));
}
