/**
 * How long a session lives (design 370 §A3), said in each instance's
 * config rather than left to Better Auth's defaults: the web's cookie
 * session and the app's bearer session are kept in one table, and each
 * instance renews only its own.
 */

const DAY_S = 24 * 60 * 60;

/**
 * A session's life, in seconds: how long it lasts from its last renewal,
 * how often a use renews it, and, where an instance has one, the most it
 * may live from its making, which no renewal moves.
 */
export interface SessionLife {
  readonly expiresIn: number;
  readonly updateAge: number;
  readonly cap?: number | undefined;
}

/**
 * The web's: a week, renewed at most daily, as Better Auth's defaults
 * have always made it. No cap: a cookie in daily use lives on.
 */
export const WEB_SESSION: SessionLife = {
  expiresIn: 7 * DAY_S,
  updateAge: DAY_S,
};

/**
 * The app's (owner, 2026-12-12): thirty days, renewed at most daily, and
 * never past a year from the sign-in that made it.
 */
export const API_SESSION = {
  expiresIn: 30 * DAY_S,
  updateAge: DAY_S,
  cap: 365 * DAY_S,
} as const satisfies SessionLife;

/**
 * The last moment a session made at `createdAt` may live under `cap`
 * seconds.
 */
export function capOf(createdAt: Date, cap: number): Date {
  return new Date(createdAt.getTime() + cap * 1000);
}

/**
 * What Better Auth hands a session-update hook as its context: the
 * endpoint's, holding the session it read if it read one, or none for a
 * write made outside any endpoint.
 */
interface RenewalContext {
  readonly context: {
    readonly session?: {
      readonly session: { readonly createdAt: Date };
    } | null;
  };
}

/**
 * When the session being renewed was made: the one the endpoint read, or
 * `undefined` for a write outside an endpoint or from one that read none.
 */
export function madeOfRenewed(
  ctx: RenewalContext | null | undefined,
): Date | undefined {
  return ctx?.context.session?.session.createdAt;
}

/**
 * A renewal's new expiry, held to the cap: Better Auth's session-update
 * hook is handed the fields it is about to write and, while it renews a
 * session it has just read, that session (`context.session`). No cap, no
 * expiry being written, or no session read: the write is left as it is,
 * and the API's reader still refuses a session past its cap
 * (`api-sessions`).
 */
export function cappedRenewal(
  cap: number | undefined,
  data: Readonly<{ expiresAt?: unknown }>,
  made: Date | undefined,
): { data: { expiresAt: Date } } | undefined {
  if (
    cap === undefined ||
    made === undefined ||
    !(data.expiresAt instanceof Date)
  )
    return;
  const last = capOf(made, cap);
  // Only an expiry at or inside the cap is left as it is: one that cannot
  // be compared (an invalid date) is held to the cap too.
  return data.expiresAt <= last ? undefined : { data: { expiresAt: last } };
}
