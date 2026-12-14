/**
 * The `apiToken` gate (design 346 §The apiToken gate): who a request's
 * `Authorization: Bearer drn_…` header holds, or why it is refused. The
 * one gate for the scheme; `modules/api` is its one caller.
 *
 * 1. **Parse** the header, then 2. **verify** its signature: a missing,
 *    malformed or forged token is `INVALID_TOKEN` with no read.
 * 3. A hash this isolate refused `TOKEN_REVOKED`, `TOKEN_EXPIRED`, or
 *    `INVALID_TOKEN` for having no row, in the last minute is answered
 *    from memory: none ever becomes valid again (a mint shows its value
 *    only once its batch has committed the row). `ACCOUNT_UNAVAILABLE` is
 *    never remembered: Keep and a lifted ban restore those tokens.
 * 4. **One read** on the primary: the token by its hash, with the owner's
 *    deletion claim and ban joined, so revocation, expiry, a ban and a
 *    deletion take effect on the next request.
 * 5. **Decide** (`decision`), a pure function of that row and `now`.
 * 6. A revoked token in use is **reported at most once an hour a runner**,
 *    under a claim on the row that no token of theirs was reported within
 *    the hour, so every isolate together sends one report a runner an
 *    hour, however many revoked tokens they hold.
 *
 * The terms are never asked (D-103): a runner behind on them still reads.
 */
import { and, eq, gte, notExists } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import {
  accountDeletions,
  apiTokens,
  userProfiles,
} from "../../../db/schema-core";
import type { ApiProblemCode } from "../../../lib/contracts/api-v1/problems";
import type { ApiTokenScope } from "../../../lib/contracts/api-tokens";
import type { KeepAlive, SentryReport } from "../../ops/sentry";
import { apiTokenHash, signedBearerToken } from "./token";

/**
Why a token is refused: each is one of the API's problem codes.
*/
export type TokenRefusal = Extract<
  ApiProblemCode,
  "INVALID_TOKEN" | "TOKEN_REVOKED" | "TOKEN_EXPIRED" | "ACCOUNT_UNAVAILABLE"
>;

/**
Who a token reads as: what an operation and the limiter are handed.
*/
export interface TokenHolder {
  readonly userId: string;
  readonly tokenId: string;
  readonly scope: ApiTokenScope;
  /**
  When it was last used, to the hour `touchApiToken` keeps; null never.
  */
  readonly lastUsedAt: number | null;
}

export type HolderAnswer =
  | { readonly held: true; readonly holder: TokenHolder }
  | {
      readonly held: false;
      readonly refusal: TokenRefusal;
      /**
      False when the request carried no `Authorization` header at all.
      */
      readonly hasCredentials: boolean;
    };

/**
 * How long an isolate answers a refused token's hash without a read.
 */
const REMEMBERED_S = 60;

/**
 * How often one runner's revoked tokens in use are reported, and how
 * stale `last_used_at` may be before a request writes it again.
 */
const HOUR_S = 3600;

type Remembered = Exclude<TokenRefusal, "ACCOUNT_UNAVAILABLE">;

/**
 * The refusals one isolate remembers, by token hash. Only a token this
 * deployment signed reaches it, so a stream of forged tokens cannot grow
 * it; an entry past its minute is dropped as the next one is written.
 */
export interface RefusalMemory {
  recall(hash: string, now: number): Remembered | undefined;
  remember(hash: string, refusal: Remembered, now: number): void;
}

export function refusalMemory(): RefusalMemory {
  const held = new Map<string, { refusal: Remembered; until: number }>();
  return {
    recall: (hash, now) => {
      const entry = held.get(hash);
      return entry !== undefined && now < entry.until
        ? entry.refusal
        : undefined;
    },
    remember: (hash, refusal, now) => {
      for (const [key, entry] of held) {
        if (entry.until <= now) held.delete(key);
      }
      held.set(hash, { refusal, until: now + REMEMBERED_S });
    },
  };
}

/**
What the gate reads a token's row with.
*/
interface TokenRow {
  readonly id: string;
  readonly userId: string;
  readonly scope: ApiTokenScope;
  readonly lastUsedAt: number | null;
  readonly expiresAt: number | null;
  readonly revokedAt: number | null;
  /**
  The owner's deletion claim's user id: null when there is no claim.
  */
  readonly claimedBy: string | null;
  readonly bannedAt: number | null;
}

/**
Step 5's answer: the holder, or the refusal.
*/
type Decision =
  | { readonly held: true; readonly holder: TokenHolder }
  | { readonly held: false; readonly refusal: TokenRefusal };

/**
 * Step 5, in its order: no row, revoked, expired (at its boundary second),
 * then the account's standing. A ban is `banned_at` and nothing else
 * (`safety/runners/bans.ts`), so an unbanned system account reads.
 */
function decision(row: TokenRow | undefined, now: number): Decision {
  const refused = (refusal: TokenRefusal): Decision => ({
    held: false,
    refusal,
  });
  if (row === undefined) return refused("INVALID_TOKEN");
  if (row.revokedAt !== null) return refused("TOKEN_REVOKED");
  if (row.expiresAt !== null && row.expiresAt <= now) {
    return refused("TOKEN_EXPIRED");
  }
  // A claim refuses whether the runner is leaving or their purge has
  // begun: `standingFrom`'s every standing but "active".
  if (row.bannedAt !== null || row.claimedBy !== null) {
    return refused("ACCOUNT_UNAVAILABLE");
  }
  return {
    held: true,
    holder: {
      userId: row.userId,
      tokenId: row.id,
      scope: row.scope,
      lastUsedAt: row.lastUsedAt,
    },
  };
}

/**
 * Step 4: one statement on the primary. The claim and the profile are
 * `LEFT JOIN`ed, so a runner with neither row still reads.
 */
async function rowOf(
  db: PrimaryCoreDb,
  hash: string,
): Promise<TokenRow | undefined> {
  const [row] = await db
    .select({
      id: apiTokens.id,
      userId: apiTokens.userId,
      scope: apiTokens.scope,
      lastUsedAt: apiTokens.lastUsedAt,
      expiresAt: apiTokens.expiresAt,
      revokedAt: apiTokens.revokedAt,
      claimedBy: accountDeletions.userId,
      bannedAt: userProfiles.bannedAt,
      // fallow-ignore-next-line code-duplication -- the token gate's read of api_tokens with its owner's claim and ban and the Desk's fingerprint match over removed_fingerprints are two modules' reads of different tables; fallow 3.34 matches drizzle builders across tables
    })
    .from(apiTokens)
    .leftJoin(accountDeletions, eq(accountDeletions.userId, apiTokens.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hash));
  return row;
}

export interface GateDeps {
  readonly db: PrimaryCoreDb;
  /**
  `API_TOKEN_SECRET`; unset or empty, every token request throws (a reported 500).
  */
  readonly secret: string | undefined;
  readonly now: number;
  readonly memory: RefusalMemory;
  /**
  Keeps the revoked-token report's claim and send alive past the response.
  */
  readonly keepAlive: KeepAlive;
  readonly report: (error: unknown, report: SentryReport) => void;
}

/**
What a report about a token names: the token and its runner, never its value.
*/
function reportContext(row: TokenRow): Record<string, string> {
  return { surface: "api-token", tokenId: row.id, userId: row.userId };
}

/**
 * Step 6: claim the hour on the row while no token of the runner's was
 * reported within it, this one included, and report only when the claim
 * changed the row. The claim is not `last_used_at`: a token used at 10:00
 * and revoked at 10:05 must still report a try at 10:10. The claim
 * commits before the report is sent, so a send the isolate never makes is
 * lost until the next hour; with the owner the only runner before launch,
 * that is not worth an outbox row (design 346, decided in PR 4).
 */
async function reportRevokedUse(
  { db, now, report }: GateDeps,
  row: TokenRow,
): Promise<void> {
  // The subquery's columns name its own FROM, the innermost scope, so it
  // reads every token of the runner's, not only the row being claimed.
  const reportedWithinHour = db
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, row.userId),
        gte(apiTokens.revokedReportedAt, now - HOUR_S),
      ),
    );
  const claimed = await db
    .update(apiTokens)
    .set({ revokedReportedAt: now })
    .where(and(eq(apiTokens.id, row.id), notExists(reportedWithinHour)))
    .returning({ id: apiTokens.id });
  if (claimed.length === 0) return;
  report(new Error("A revoked API token was used"), {
    context: reportContext(row),
    tags: {},
    fingerprint: ["api-token-revoked", row.id],
  });
}

/**
 * Step 6 as the gate hands it on: a claim or send that fails is reported
 * and rejects nothing (laws 5 and 7), since the refusal is already given.
 */
async function reportedRevokedUse(deps: GateDeps, row: TokenRow) {
  try {
    await reportRevokedUse(deps, row);
  } catch (error) {
    deps.report(error, {
      context: reportContext(row),
      tags: {},
    });
  }
}

/**
 * Who `headers` holds, under `deps`. Throws only when the secret is unset,
 * which no request can fix: the caller reports it as a 500.
 */
export async function tokenHolder(
  headers: Headers,
  deps: GateDeps,
): Promise<HolderAnswer> {
  const { secret, now, memory } = deps;
  if (secret === undefined || secret === "") {
    throw new Error("API_TOKEN_SECRET is not set");
  }
  const header = headers.get("authorization");
  if (header === null) {
    return { held: false, refusal: "INVALID_TOKEN", hasCredentials: false };
  }
  const refused = (refusal: TokenRefusal): HolderAnswer => ({
    held: false,
    refusal,
    hasCredentials: true,
  });
  const token = await signedBearerToken(header, secret);
  if (token === undefined) return refused("INVALID_TOKEN");
  const hash = await apiTokenHash(token);
  const recalled = memory.recall(hash, now);
  if (recalled !== undefined) return refused(recalled);
  const row = await rowOf(deps.db, hash);
  const decided = decision(row, now);
  if (decided.held) return decided;
  const { refusal } = decided;
  if (refusal !== "ACCOUNT_UNAVAILABLE") memory.remember(hash, refusal, now);
  if (row !== undefined && row.revokedAt !== null) {
    deps.keepAlive(reportedRevokedUse(deps, row));
  }
  return refused(refusal);
}

/**
 * Step 7's write: `last_used_at`, only when it is unset or more than an
 * hour old (design 130 §`last_used_at`), so a token read every minute
 * writes once an hour. The caller keeps it alive and catches its failure
 * (law 5): a request that passed the gate is answered whatever this does.
 */
export async function touchApiToken(
  db: PrimaryCoreDb,
  holder: TokenHolder,
  now: number,
): Promise<void> {
  // Never used reads as used at 0, long past any hour.
  if ((holder.lastUsedAt ?? 0) > now - HOUR_S) return;
  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(eq(apiTokens.id, holder.tokenId));
}
