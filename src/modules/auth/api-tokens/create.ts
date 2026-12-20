/**
 * Making a read token (design 346 §Tokens): Settings' Create, proved with
 * the account's password, or, for an account with none, with the link
 * emailed to it (`./link.ts`); then one guarded batch that claims the
 * press's key, spends the link where one is the proof, inserts the token
 * while the runner holds fewer than `API_TOKENS_HELD_MAX` unrevoked
 * ones, counts the day's creates, and owes the `api_token_created` email
 * while that count allows the token (D-104, law 8c). A miss of any of
 * them rolls the batch back, the link's spend with it, and each answers
 * as itself.
 *
 * The value leaves here once, in the answer, and is never stored, logged
 * or emailed: the row keeps its SHA-256.
 */
import { and, count, eq, isNull, lt, sql } from "drizzle-orm";

import { apiTokens } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import {
  API_TOKENS_HELD_MAX,
  type ApiTokenScope,
} from "../../../lib/contracts/api-tokens";
import {
  isoCalendarDay,
  proseDayLabel,
  startOfDayAfter,
  viewerDayTimeLabel,
  type ViewerZone,
} from "../../../lib/dates";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { rowWhere } from "../../../lib/sql/row-where";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import {
  hasPasswordCredential,
  provedPress,
  type ProofAsked,
  type ProofRefusal,
} from "../../account/data";
import {
  emailLinkSpend,
  type OwedMail,
  type ReadLink,
} from "../../account/verification";
import { emailDebt } from "../../email";
import { viewerZone } from "../../notifications";
import { keyRow, keyedTarget, type CreateKind } from "../../ops/create-keys";
import { countInBatch } from "../../ops/limits";
import {
  outboxInsertWhere,
  oweOutbox,
  type EmailReceipt,
  type OutboxDebt,
} from "../../ops/outbox";
import { liveTokenLink, noPasswordHeld } from "./link";
import { mintApiToken } from "./token";
import { viewOf, VIEW_COLUMNS, type ApiTokenView } from "./view";

export interface ApiTokenRequest extends ProofAsked {
  /**
  The emailed link, the proof of an account with no password; none with one.
  */
  readonly link: string | undefined;
  readonly name: string;
  readonly scope: ApiTokenScope;
  /**
  The last day it works, `2026-12-31`, in the runner's zone; none never expires.
  */
  readonly expiresOn: string | undefined;
  readonly idempotencyKey: string;
}

export interface ApiTokenEffects extends OwedMail {
  /**
  `API_TOKEN_SECRET`; unset or empty, Create is refused before anything is
  written.
  */
  readonly secret: string | undefined;
}

export type ApiTokenCreated =
  | ProofRefusal
  /**
  Made: `value` is shown once and never again.
  */
  | {
      readonly status: "created";
      readonly token: ApiTokenView;
      readonly value: string;
      /**
      Never: a token made now has not been revoked.
      */
      readonly revokedAt?: never;
    }
  /**
   * A repeat of a press that made one: that token, without its value, and
   * when it was revoked if it has been since.
   */
  | {
      readonly status: "replayed";
      readonly token: ApiTokenView;
      readonly revokedAt?: number;
    }
  /**
  An account with no password sent no link: it asks for one first.
  */
  | { readonly status: "needs-password" }
  /**
   * The link is spent, has run out, is another runner's or not a link at
   * all; or an account with a password sent one, which is never its proof.
   */
  | { readonly status: "link-run-out" }
  | { readonly status: "held-max" }
  | { readonly status: "day-limit" }
  | { readonly status: "expiry-not-after-today" };

/**
What a guard that missed means, by its label.
*/
const MISSED = {
  "api-token-link": { status: "link-run-out" },
  "api-token-cap": { status: "held-max" },
  "api-token-day": { status: "day-limit" },
} as const satisfies Record<string, ApiTokenCreated>;

type Missed = keyof typeof MISSED;

function isMissed(label: string): label is Missed {
  return Object.hasOwn(MISSED, label);
}

/**
 * The token a press's key made, for a repeat of it. A key the batch found
 * and this read does not, or whose token is gone, is not one a page can
 * be answered with: refused as out of date.
 */
async function replayed(
  db: PrimaryCoreDb,
  userId: string,
  tokenId: string | undefined,
): Promise<ApiTokenCreated> {
  // A key the batch found and this read does not reads `IS NULL`, which
  // no row is, as ops' answeredRow reads it.
  const none = sql`NULL`;
  const [token] = await db
    .select({ ...VIEW_COLUMNS, revokedAt: apiTokens.revokedAt })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        sql`${apiTokens.id} IS ${tokenId ?? none}`,
      ),
    )
    .limit(1);
  if (token === undefined) throw changedSinceLoaded();
  const { revokedAt, ...row } = token;
  const view = viewOf(row);
  return revokedAt === null
    ? { status: "replayed", token: view }
    : { status: "replayed", token: view, revokedAt };
}

/**
 * The runner's zone, and when a token stops: never, with no day chosen;
 * or, chosen to last through `expiresOn`, the start of the next day in
 * that zone as it is now, fixed at mint, so a later move does not change
 * the instant. The zone is the runner's own clock (R-96 (3), #1110): their
 * place's, else their device's, the one API tokens and Create's date say
 * days on, so the day picked, the day shown and the day emailed are one.
 * `undefined` for a day not after today there.
 */
async function timingOf(
  db: PrimaryCoreDb,
  userId: string,
  expiresOn: string | undefined,
  now: number,
): Promise<
  { readonly zone: ViewerZone; readonly expiresAt?: number } | undefined
> {
  const zone = await viewerZone(db, userId);
  if (expiresOn === undefined) return { zone };
  if (expiresOn <= isoCalendarDay(now, zone.homeZone)) return undefined;
  return { zone, expiresAt: startOfDayAfter(expiresOn, zone.homeZone) };
}

/**
 * The batch's statements, in order: the key first, so a copy of the
 * press racing past the read before it answers as the replay it is,
 * whatever else it would have missed; the link's spend, where a link is
 * the proof, held to the account still having no password, so two
 * presses with one link make one token and a password set since the
 * read makes none; the token,
 * while the runner holds fewer than the cap; the day's count; and the
 * email, owed beside the token only while that count allows it, so a miss
 * takes the token back with it.
 */
function mintBatch(
  db: PrimaryCoreDb,
  mint: Readonly<{
    keyed: Readonly<{ userId: string; kind: CreateKind; key: string }>;
    link: ReadLink | undefined;
    token: ApiTokenView;
    hash: string;
    debt: OutboxDebt;
    day: Omit<ReturnType<typeof countInBatch>, "receipt">;
  }>,
  now: number,
) {
  const { keyed, link, token, hash, debt, day } = mint;
  const { userId } = keyed;
  const key = keyRow(db, { ...keyed, targetId: token.id, while: sql`1` });
  const held = db
    .select({ held: count() })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)));
  const underCap = lt(sql`(${held})`, API_TOKENS_HELD_MAX);
  const row = rowWhere(
    apiTokens,
    { ...token, userId, tokenHash: hash },
    underCap,
  );
  const owed = {
    table: apiTokens,
    where: sql`${eq(apiTokens.id, token.id)} AND ${day.allowed}`,
  };
  const spend =
    link === undefined
      ? []
      : guarded(
          db,
          emailLinkSpend(db, link, now, noPasswordHeld(userId)),
          "api-token-link",
        );
  return [
    ...guarded(db, key, "api-token-key"),
    ...spend,
    ...guarded(db, db.insert(apiTokens).select(row), "api-token-cap"),
    day.count,
    ...guarded(db, outboxInsertWhere(db, debt, owed, now), "api-token-day"),
  ] as const;
}

/**
 * The `api_token_created` email: the token's id, name and scope, and its
 * times on the runner's clock, and, for an account with no password, the
 * foot that says to sign out everywhere. Never its value.
 */
function tokenEmail(
  receipt: EmailReceipt<"api_token_created">,
  userId: string,
  token: ApiTokenView,
  timing: Readonly<{ zone: ViewerZone; hasPassword: boolean }>,
) {
  const { expiresAt } = token;
  const { zone } = timing;
  return emailDebt(
    receipt,
    {
      to: { userId },
      template: {
        kind: "api_token_created",
        tokenId: token.id,
        name: token.name,
        scope: token.scope,
        createdAt: viewerDayTimeLabel(token.createdAt, zone),
        // The last day it works, which the runner chose: the day before
        // the instant it stops.
        ...(expiresAt !== undefined && {
          expiresOn: proseDayLabel(expiresAt - 1, zone.homeZone),
        }),
        ...(!timing.hasPassword && { hasPassword: false as const }),
      },
    },
    { dedupeKey: `api_token_created:${token.id}` },
  );
}

const LINK_RUN_OUT = { status: "link-run-out" } as const;

/**
A press proved and keyed: what the batch is built from.
*/
interface Pressed {
  readonly keyed: Readonly<{ userId: string; kind: CreateKind; key: string }>;
  /**
  The link to spend in the batch, where it is the proof.
  */
  readonly link: ReadLink | undefined;
  readonly hasPassword: boolean;
}

/**
 * An account with no password's press: the key first, so a repeat of a
 * press whose batch spent the link answers the token it made (law 8b);
 * then the link, live only while it is the runner's own, unspent and
 * unexpired. Anything else is one answer, so another runner's link reads
 * as a spent one.
 */
async function linkPress(
  db: PrimaryCoreDb,
  request: ApiTokenRequest,
  link: string,
  now: number,
): Promise<ApiTokenCreated | Pressed> {
  const { userId, idempotencyKey: key } = request;
  const keyed = { userId, kind: "api_token" as const, key };
  const answered = await keyedTarget(db, keyed);
  if (answered !== undefined) return replayed(db, userId, answered);
  const live = await liveTokenLink(db, userId, link, now);
  return live === undefined
    ? LINK_RUN_OUT
    : { keyed, link: live, hasPassword: false };
}

/**
 * The proof the account takes as it is now: its password for an account
 * with one, never a link and never a fresh sign-in; the emailed link for
 * an account with none (owner, 2026-12-11). Read on the primary, so a
 * password set since the link was sent is the proof from then on.
 */
async function pressOf(
  db: PrimaryCoreDb,
  request: ApiTokenRequest,
  now: number,
): Promise<ApiTokenCreated | Pressed> {
  if (await hasPasswordCredential(db, request.userId)) {
    if (request.link !== undefined) return LINK_RUN_OUT;
    const press = await provedPress(db, request, "api_token", {
      now,
      repeat: replayed,
    });
    return press.status === "proved"
      ? { keyed: press.keyed, link: undefined, hasPassword: true }
      : press;
  }
  return request.link === undefined
    ? { status: "needs-password" }
    : linkPress(db, request, request.link, now);
}

/**
Make a read token for the runner, or say why not.
*/
export async function createApiToken(
  db: PrimaryCoreDb,
  request: ApiTokenRequest,
  effects: ApiTokenEffects,
  now = nowSeconds(),
): Promise<ApiTokenCreated> {
  const { secret } = effects;
  // An empty value is a secret nobody set, and signs as weakly as none.
  if (secret === undefined || secret === "") {
    throw new Error("API_TOKEN_SECRET is not set");
  }
  const press = await pressOf(db, request, now);
  if (!("keyed" in press)) return press;
  const { keyed, link, hasPassword } = press;
  const timing = await timingOf(db, keyed.userId, request.expiresOn, now);
  if (timing === undefined) return { status: "expiry-not-after-today" };
  const { userId } = keyed;
  const { zone, expiresAt } = timing;
  const { token: value, hash } = await mintApiToken(secret);
  const token: ApiTokenView = {
    id: newUlid(),
    name: request.name,
    scope: request.scope,
    createdAt: now,
    // As a row reads back: a replay answers the same view.
    lastUsedAt: undefined,
    expiresAt,
  };
  const day = countInBatch(db, "api-token-runner", userId, now);
  const debt = oweOutbox(
    tokenEmail(day.receipt, userId, token, { zone, hasPassword }),
  );
  const made = await runGuarded(
    db,
    mintBatch(db, { keyed, link, token, hash, debt, day }, now),
  );
  if (!made.ok) {
    return isMissed(made.missed)
      ? MISSED[made.missed]
      : replayed(db, userId, await keyedTarget(db, keyed));
  }
  effects.keepAlive(effects.settle(db, debt, effects.report));
  return { status: "created", token, value };
}
