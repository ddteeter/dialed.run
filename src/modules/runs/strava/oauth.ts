/**
 * Strava connect/disconnect (102 §6, task 127). Writes only
 * `strava_connections` and `strava_revocations` — no other module may
 * import those tables (docs/contracts.md). Pure of request plumbing (the
 * `StravaApi` seam is injected) so this is fully unit-testable without
 * live credentials; functions.ts supplies the real `createStravaApi` when
 * secrets are configured.
 *
 * `captureException` is injected into `connectFromCallback` and
 * `disconnectStrava` for the same reason `StravaApi` is: importing it from
 * `modules/ops` here would pull in `ops/outbox/outbox-handlers.ts`
 * through the barrel, which imports this module's own barrel (`../runs`)
 * for the Strava reminder handlers —
 * `runs -> strava/oauth -> ops -> outbox/outbox-handlers.ts -> runs`, a
 * cycle dependency-cruiser's `no-circular` rejects. (The cron and queue
 * handlers that once closed it, `ops/queues.ts` and `ops/scheduled.ts`,
 * are `dispatch/` now, design 247.) `functions.ts` supplies the real
 * `captureException` from `modules/ops`, which is not on that path.
 *
 * **There is no token refresh here, on purpose** (task 127, STR-1). The
 * app never reads activity data, so a stored grant is used for exactly one
 * thing — revoking it — and `/oauth/revoke` takes the refresh token, which
 * does not expire until it is rotated. The refresh path and R-1's "broken
 * after three failures" logic it carried had no production caller
 * (finding 0.1), and with revocation fixed they have no reason to exist.
 * A grant the runner kills on Strava's side arrives as a deauthorization
 * event instead (./deauthorize.ts).
 */
import type { PrimaryCoreDb } from "../../../env";
import { eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { stravaConnections, stravaRevocations } from "../../../db/schema-core";
import type { CoreDb } from "../core-db";
import { newUlid } from "../../../lib/ids";
import { stravaOriginSchema } from "../../../lib/strava-origin";
import type { StravaOrigin } from "../../../lib/strava-origin";
import { firstRowWhere, hasRowWhere } from "../../../lib/sql/keyed-read";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { rowWhere } from "../../../lib/sql/row-where";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { StravaApiError } from "./api";
import type { ExchangeReceipt, StravaApi, StravaConfig } from "./api";
import {
  disconnectedEmail,
  disconnectionWrites,
  revocationAndRemoval,
  revocationOf,
  type Owe,
} from "./deauthorize";
import type { RevokeJob } from "../queue-messages";
import { nowSeconds } from "../../../lib/now";
import { countWithin } from "../../ops/limits";

export interface RevokeQueueProducer {
  send(message: RevokeJob): Promise<unknown>;
}

export type StravaConnectionRow = typeof stravaConnections.$inferSelect;

/**
 * The cookie the OAuth `state` nonce round-trips in (R-41). Named once:
 * the connect redirect writes it and the callback reads it. `__Host-`
 * (SA-L17): the browser keeps it only as this host set it, `Secure`, with
 * `Path=/` and no `Domain`.
 */
export const STRAVA_STATE_COOKIE = "__Host-strava_oauth_state";

/**
 * What the callback clears the cookie with: a `__Host-` cookie is refused,
 * set or cleared, without `Secure` and `Path=/`, and the serializer
 * throws on one that lacks them.
 */
export const STRAVA_STATE_COOKIE_CLEAR = { path: "/", secure: true } as const;

/**
 * What the state cookie holds: the nonce, then — when the trip started
 * somewhere other than T1 — this and the origin (round 39 #66, design
 * 172). A ULID has no `.`, so the first one ends the nonce. One cookie,
 * one lifetime, and no new name in the privacy policy's cookie list.
 */
const ORIGIN_SEPARATOR = ".";

/**
 * The state cookie read back: the nonce the callback must match exactly,
 * and the origin, parsed — a value that is not one is T1, never echoed.
 */
export function readStateCookie(value: string | undefined): {
  nonce: string | undefined;
  from: StravaOrigin | undefined;
} {
  if (value === undefined) return { nonce: undefined, from: undefined };
  const at = value.indexOf(ORIGIN_SEPARATOR);
  if (at === -1) return { nonce: value, from: undefined };
  return {
    nonce: value.slice(0, at),
    from: stravaOriginSchema.safeParse(value.slice(at + 1)).data,
  };
}

/**
 * How long a runner has on Strava's consent screen before the nonce is
 * gone and the callback says the link expired.
 */
const STATE_COOKIE_MAX_AGE_S = 600;

/**
T1, Strava's settings: where the Connect button is.
*/
const STRAVA_SETTINGS_PAGE = "/runs/strava";

/**
 * Whether a Strava callback may be exchanged for tokens (R-41).
 *
 * The CSRF guard, as a decision rather than a branch inside the server
 * function: `state` is a nonce this app minted and put in an httpOnly
 * cookie, so a callback whose `state` does not match the cookie was not
 * started here. Everything it needs is passed in — the server function
 * reads the cookie and the query, and does nothing else.
 *
 * The refusals are deliberately indistinguishable to the caller: a
 * mismatched state and a missing one are the same answer, because telling
 * them apart tells an attacker which half they got right.
 */
export function stravaCallbackOutcome(callback: {
  expectedState: string | undefined;
  code?: string | undefined;
  state?: string | undefined;
  error?: string | undefined;
}): { ok: true; code: string } | { ok: false; reason: string } {
  // The user pressed "cancel" on Strava's own screen. Not a failure, and
  // saying "expired" for it would be a lie.
  if (callback.error !== undefined) {
    return { ok: false, reason: "Strava connection was cancelled." };
  }
  // The nonce check is `state === expectedState`, and a state that is
  // there is the case it cannot make on its own: with no cookie and no
  // `state` on the callback, undefined equals undefined and a forged link
  // would pass. A cookie of its own needs no check, since an absent one
  // never equals a state that is there. An empty value is an absent one,
  // on either side.
  const { expectedState, code = "", state } = callback;
  const isOurs = state !== undefined && state !== "" && state === expectedState;
  return isOurs && code !== ""
    ? { ok: true, code }
    : { ok: false, reason: "That connection link expired. Try again." };
}

/**
Pure builder — the redirect_uri is derived by the caller from the live
request, never hardcoded, so this works in any environment.
*/
export function stravaAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    // Strava asks every time, a reconnect included (SA-L17).
    approval_prompt: "force",
    scope: "activity:read",
    state,
  });
  return `https://www.strava.com/oauth/authorize?${params.toString()}`;
}

/**
 * The official Connect with Strava button's destination (STR-7, round 26
 * #21): *"The button is the link."* A link cannot mint a nonce, so it
 * points here, and this answers with the nonce in a cookie and a 302 to
 * Strava's `/oauth/authorize`.
 *
 * Signed out, the runner goes to log in; with no credentials configured,
 * back to T1, which draws no connect button in that case — so neither is
 * a dead end, and neither mints a nonce for a flow that cannot finish.
 *
 * `from` is the link's `?from=`, unparsed: an origin rides the cookie
 * beside the nonce (`readStateCookie`), and anything else is dropped.
 */
export function stravaConnectRedirect(request: {
  userId: string | undefined;
  config: StravaConfig | undefined;
  origin: string;
  state: string;
  from?: unknown;
}): Response {
  if (request.userId === undefined) {
    // Log-in's way back is T1, where the button is: a client navigation
    // after log-in cannot land on this handler, which only the server has.
    const back = new URLSearchParams({ redirect: STRAVA_SETTINGS_PAGE });
    return redirectTo(`${request.origin}/auth/login?${back.toString()}`);
  }
  if (request.config === undefined) {
    return redirectTo(`${request.origin}${STRAVA_SETTINGS_PAGE}`);
  }
  const response = redirectTo(
    stravaAuthorizeUrl(
      request.config.clientId,
      `${request.origin}/runs/strava-callback`,
      request.state,
    ),
  );
  // `Path=/` because the callback is a different path from this one, and a
  // cookie with no path is scoped to the directory that set it.
  const from = stravaOriginSchema.safeParse(request.from).data;
  const value =
    from === undefined
      ? request.state
      : `${request.state}${ORIGIN_SEPARATOR}${from}`;
  response.headers.append(
    "set-cookie",
    `${STRAVA_STATE_COOKIE}=${value}; Path=/; Max-Age=${String(STATE_COOKIE_MAX_AGE_S)}; HttpOnly; Secure; SameSite=Lax`,
  );
  return response;
}

function redirectTo(location: string): Response {
  return new Response(undefined, { status: 302, headers: { location } });
}

export async function getStravaConnection(
  db: CoreDb,
  userId: string,
): Promise<StravaConnectionRow | undefined> {
  return firstRowWhere(
    db,
    stravaConnections,
    eq(stravaConnections.userId, userId),
  );
}

/**
 * Whether this runner is connected, and nothing else — the read-only
 * account page's Strava row (round 30 #4a), which has no use for the
 * token. One primary-key seek.
 */
export async function isStravaConnected(
  // `hasRowWhere`'s wider handle, so the account module's spelling fits.
  db: Parameters<typeof hasRowWhere>[0],
  userId: string,
): Promise<boolean> {
  return hasRowWhere(
    db,
    stravaConnections,
    stravaConnections.userId,
    eq(stravaConnections.userId, userId),
  );
}

/**
 * What T1 and T3a draw: whether this runner is connected. Round 55 · 238
 * draws no "last run seen" (owner, 2026-11-13): its only trace was the
 * newest reminder's time, which says nothing the bell does not.
 */
export async function stravaStatusOf(
  db: CoreDb,
  userId: string,
): Promise<StravaStatus> {
  const row = await getStravaConnection(db, userId);
  return row === undefined
    ? { connected: false }
    : { connected: true, connectedAt: row.connectedAt };
}

/**
 * T1 or T3: whether this runner is connected, and if so the connection
 * as T3 shows it, for its Disconnect to hold to.
 */
export type StravaStatus =
  | { readonly connected: false }
  | ({ readonly connected: true } & ConnectionShown);

/**
 * The connection a page showed, by when it was made (#1408): T3's
 * Disconnect is held to it. A reconnect makes a new one, which a late
 * Disconnect leaves. A connection made before `connected_at` existed has
 * none, and is shown as such.
 */
export interface ConnectionShown {
  readonly connectedAt: number | null;
}

/**
 * How long a revoke job's mark on its row holds off a reconnect (#1834):
 * past the ten seconds its call to Strava may take, so a mark older than
 * this is a job that stopped, and its row is only owed.
 */
export const REVOKE_LEASE_SECONDS = 60;

/**
Exchanges the OAuth `code` and upserts the connection. Re-running
with a fresh code (the runner reconnects) replaces the row outright; a
reconnect to a different Strava athlete owes Strava a revoke of the grant
it replaces, in the same batch (SA-L17, law 8c), which the daily digest
drains. The same athlete owes none: revoking its old token could take the
new grant with it.

It connects nothing while a revoke job may be calling Strava with
the token this exchange was handed, nor once one did while Strava was
answering (#1834). That call takes the new grant with it, so nothing is
written, and the runner can try again once it
has landed.
*/
export async function completeStravaConnect(
  db: PrimaryCoreDb,
  receipt: ExchangeReceipt,
  api: StravaApi,
  userId: string,
  code: string,
): Promise<{ ok: boolean }> {
  // Read before the exchange, so a revoke that lands while Strava answers,
  // and takes its row with it, is still seen: a token owed a revoke then,
  // with no row now, is dead. Every row is one grant awaiting its revoke,
  // so there are few.
  const owedBefore = await db
    .select({ refreshToken: stravaRevocations.refreshToken })
    .from(stravaRevocations);
  const tokens = await api.exchangeCode(receipt, code);
  const wasOwed = owedBefore.some(
    (owed) => owed.refreshToken === tokens.refreshToken,
  );
  const connection = {
    athleteId: tokens.athleteId,
    refreshToken: tokens.refreshToken,
    connectedAt: nowSeconds(),
  };
  // The grant this connection replaces is the row the upsert below
  // overwrites, read when the batch runs, before it: another athlete's
  // owes a revoke, the same athlete's none.
  const anotherAthletes = sql`${stravaConnections.userId} = ${userId} and ${stravaConnections.athleteId} <> ${tokens.athleteId}`;
  const leaseStart = connection.connectedAt - REVOKE_LEASE_SECONDS;
  const itsRevoke = sql`select 1 from ${stravaRevocations} where ${stravaRevocations.refreshToken} = ${tokens.refreshToken}`;
  const notRevokedSince = wasOwed ? sql`exists (${itsRevoke})` : sql`1`;
  const noRevokeOnItsWay = sql`not exists (${itsRevoke} and ${stravaRevocations.claimedAt} > ${leaseStart}) and ${notRevokedSince}`;
  const row = { userId, ...connection };
  const connect = db
    .insert(stravaConnections)
    .select(rowWhere(stravaConnections, row, noRevokeOnItsWay))
    .onConflictDoUpdate({
      target: stravaConnections.userId,
      set: connection,
    });
  const made = await runGuarded(db, [
    revocationOf(db, newUlid(), connection.connectedAt, anotherAthletes),
    ...guarded(db, connect, "revoke-on-its-way"),
    // A reconnect cancels a revocation still owed for the same grant, in
    // the same batch: Strava may hand back the refresh token it issued
    // before, and a stale `strava_revocations` row would then revoke the
    // grant the runner has just made.
    // batch-unguarded -- most reconnects have no revocation still owed for this
    // token, and the connection's upsert before it does not read one
    db
      .delete(stravaRevocations)
      .where(eq(stravaRevocations.refreshToken, tokens.refreshToken)),
  ]);
  return { ok: made.ok };
}

/**
 * Strava's refusal when the app is at its athlete capacity (STR-6): the
 * friends stage runs at the self-serve cap of ten, and the eleventh
 * friend's token exchange is refused with **403** and the message "Limit
 * of connected athletes exceeded".
 *
 * Both halves are keyed on, so a 403 for any other reason stays a generic
 * failure rather than telling a runner the app is full when it is not.
 */
export function isCapacityRefusal(error: unknown): boolean {
  return (
    error instanceof StravaApiError &&
    error.status === 403 &&
    (error.refusal?.includes("connected athletes") ?? false)
  );
}

/**
 * What the callback screen draws: connected, or why not — with `full`
 * set only for the capacity refusal, which has its own receipt.
 */
export type StravaConnectResult =
  { ok: true } | { ok: false; reason: string; full: boolean };

/**
 * The whole callback, as one decision the server function delegates to:
 * the CSRF guard, the configuration, the exchange, and what each failure
 * tells the runner.
 *
 * An exchange Strava refuses or never answers is a result, not a throw —
 * the screen says so and offers Try again, where a throw from a loader was
 * a crash page. It is reported, because a failure here that is not the
 * capacity is something we did not expect.
 *
 * A callback refused for want of the state cookie is read against the
 * runner's connection first (#2298). The page's first load clears that
 * cookie, so a reload after connecting arrives with nothing to compare,
 * and "not connected" would be false. It is answered as the first load
 * was, ahead of the count, so it spends no exchange. A refusal with the
 * cookie there is a new try's own answer, connected already or not.
 */
export async function connectFromCallback(
  db: PrimaryCoreDb,
  api: StravaApi | undefined,
  userId: string,
  callback: Parameters<typeof stravaCallbackOutcome>[0],
  captureException: (error: unknown, context: Record<string, string>) => void,
): Promise<StravaConnectResult> {
  const outcome = stravaCallbackOutcome(callback);
  if (!outcome.ok) {
    return callback.expectedState === undefined &&
      (await isStravaConnected(db, userId))
      ? { ok: true }
      : { ...outcome, full: false };
  }
  if (api === undefined) {
    return { ok: false, reason: "Strava isn't configured yet.", full: false };
  }
  const receipt = await countExchange(db, userId);
  if (receipt === undefined) return NOT_CONNECTED;
  try {
    const connected = await completeStravaConnect(
      db,
      receipt,
      api,
      userId,
      outcome.code,
    );
    return connected.ok ? { ok: true } : NOT_CONNECTED;
  } catch (error) {
    if (isCapacityRefusal(error)) {
      return { ok: false, reason: "Strava is full for now.", full: true };
    }
    captureException(error, { userId, surface: "strava-connect" });
    return NOT_CONNECTED;
  }
}

/**
 * How many codes one runner's callbacks may exchange with Strava in an
 * hour (owner, 2026-11-21). A connect is one exchange, and a few retries
 * fit; past it the callback answers as a refused exchange does.
 */
export const STRAVA_EXCHANGES_PER_HOUR = 5;

const HOUR_SECONDS = 3600;

const NOT_CONNECTED = {
  ok: false,
  reason: "Strava didn't connect.",
  full: false,
} as const;

/**
 * Counts one exchange for the runner, before it is made, and hands back
 * its receipt while it is within `STRAVA_EXCHANGES_PER_HOUR`.
 */
function countExchange(
  db: CoreDb,
  userId: string,
): Promise<ExchangeReceipt | undefined> {
  return countWithin(
    db,
    "strava-connect-runner",
    userId,
    STRAVA_EXCHANGES_PER_HOUR,
    HOUR_SECONDS,
  );
}

/**
 * Disconnect locally, then hand the upstream revoke to the queue.
 *
 * The local delete is what the user asked for and it happens immediately —
 * law 5, a failing upstream must never block the user's own action. The
 * revoke is owed to another system, so its intent is a row
 * (`strava_revocations`) written in the same batch as the delete (law 8c),
 * and the queue message is only a fast path to it.
 *
 * **The row carries the refresh token** (STR-2). It used to copy the
 * access token, which Strava kills six hours after issue — so a
 * revocation drained any later than that was refused, retried and
 * re-dispatched every day, forever, while the grant stayed live.
 *
 * **Silent: no email.** This is the account deletion's disconnect (the
 * request and the purge), and a runner leaving gets the deletion's own
 * mail, not a Strava one. The runner's own disconnect is
 * `disconnectStravaAndTell`.
 */
export async function disconnectStrava(
  db: PrimaryCoreDb,
  queue: RevokeQueueProducer | undefined,
  userId: string,
  captureException: (error: unknown, context: Record<string, string>) => void,
): Promise<void> {
  await disconnect(db, queue, userId, captureException, () => []);
}

/**
 * The runner's own disconnect, from T1 (legal-readiness C3): everything
 * `disconnectStrava` does, and the same "Strava disconnected" email a
 * disconnect from Strava's side sends, owed in the same batch as the
 * delete (a write plus the mail recording it), keyed by this moment.
 *
 * **Exactly one email, from either side.** Our revoke makes Strava send
 * a deauthorization event for this grant, and `deauthorizeAthlete` finds
 * its grant by the connection row — which this batch has deleted — so it
 * stops before owing anything. A second press finds no row either.
 *
 * `owe` is the queue entry's outbox seam, as the consumer's is: `ops`
 * imports this module, so this module cannot import `ops`.
 */
export async function disconnectStravaAndTell(
  db: PrimaryCoreDb,
  queue: RevokeQueueProducer | undefined,
  userId: string,
  captureException: (error: unknown, context: Record<string, string>) => void,
  owe: Owe,
  shown: ConnectionShown,
): Promise<void> {
  await disconnect(
    db,
    queue,
    userId,
    captureException,
    () => [owe(disconnectedEmail(userId, nowSeconds()))],
    shown,
  );
}

async function disconnect(
  db: PrimaryCoreDb,
  queue: RevokeQueueProducer | undefined,
  userId: string,
  captureException: (error: unknown, context: Record<string, string>) => void,
  told: () => ReturnType<Owe>[],
  shown?: ConnectionShown,
): Promise<void> {
  // None: a retry of a disconnect that landed, or Strava's side took it.
  const connection = await getStravaConnection(db, userId);
  if (connection === undefined) return;

  const revocationId = newUlid();
  const mine = eq(stravaConnections.userId, userId);
  // The runner's own press is held to the connection the page showed
  // (#1408); a deletion's takes whatever is there.
  const theirs =
    shown === undefined
      ? mine
      : sql`${mine} and ${stravaConnections.connectedAt} is ${shown.connectedAt}`;
  const removed = await runGuarded(db, [
    // A miss writes nothing: no revoke, and no email for a grant that
    // stands.
    ...disconnectionWrites(
      db,
      {
        athleteId: connection.athleteId,
        revocationId,
        at: nowSeconds(),
        which: theirs,
      },
      "strava-connection-shown",
    ),
    ...told(),
  ]);
  if (!removed.ok) {
    // Gone another way between the read and the batch (Strava's side, the
    // purge, or the runner's other tab): done, and nothing of ours to
    // revoke. One that stands is not the one the page showed.
    if ((await getStravaConnection(db, userId)) === undefined) return;
    throw changedSinceLoaded();
  }
  await dispatchRevocation(queue, revocationId, captureException);
}

/**
 * The revoke's fast path, after the batch that wrote its row. If it fails
 * the row stays, and the daily digest re-dispatches it
 * (`redispatchStrandedRevocations`), so this is an optimisation, not the
 * guarantee. No queue is a configuration, not a failure.
 */
async function dispatchRevocation(
  queue: RevokeQueueProducer | undefined,
  revocationId: string,
  captureException: (error: unknown, context: Record<string, string>) => void,
): Promise<void> {
  if (queue === undefined) return;
  try {
    await queue.send({ type: "strava_revoke", revocationId });
  } catch (error) {
    captureException(error, {
      surface: "strava-revoke-dispatch",
      revocationId,
    });
  }
}

/**
 * Disconnecting a runner's Strava as part of another write (#1497): an
 * age closure revokes the grant in its own batch. `writes`, on the
 * primary this read was on, go in that batch, unheld, so a connection gone since this read revokes nothing
 * and refuses nothing; `afterwards` is the revoke's fast path, for once
 * the batch has landed. A runner with no connection at the read gets
 * the revocation and the delete, for a connection made since, and no
 * `afterwards`.
 */
export interface StravaDisconnection {
  readonly writes: () => BatchItem<"sqlite">[];
  readonly afterwards?: (
    queue: RevokeQueueProducer | undefined,
    captureException: (error: unknown, context: Record<string, string>) => void,
  ) => Promise<void>;
}

export async function stravaDisconnectionOf(
  db: PrimaryCoreDb,
  userId: string,
  at = nowSeconds(),
): Promise<StravaDisconnection> {
  const connection = await getStravaConnection(db, userId);
  const revocationId = newUlid();
  const grant = {
    revocationId,
    at,
    which: eq(stravaConnections.userId, userId),
  };
  if (connection === undefined) {
    // A first connection made between this read and the batch is revoked
    // with it (#1497): the daily digest dispatches its revocation, and with
    // none made the statements write nothing. It can have no dead-lettered
    // reminder yet.
    return { writes: () => revocationAndRemoval(db, grant) };
  }
  return {
    writes: () =>
      disconnectionWrites(db, { ...grant, athleteId: connection.athleteId }),
    afterwards: (queue, captureException) =>
      dispatchRevocation(queue, revocationId, captureException),
  };
}
