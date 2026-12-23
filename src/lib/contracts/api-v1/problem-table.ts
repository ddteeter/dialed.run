/**
 * The API's problem codes and each one's status and title (designs 346
 * and 370): data only, read through `./problems`, which says what they
 * mean to a caller. Apart from it so the table's rows, each the shape of
 * every other, are out of the duplication check while the code that reads
 * them is in it (owner, 2026-12-13).
 */

/**
 * Every code. The table below must hold each one and nothing else, which
 * its type makes the compiler check.
 */
export const apiProblemCodes = [
  "INVALID_REQUEST",
  "INVALID_TOKEN",
  "TOKEN_REVOKED",
  "TOKEN_EXPIRED",
  "AUTH_REQUIRED",
  "CREDENTIALS_REFUSED",
  "ACCOUNT_UNAVAILABLE",
  "TERMS_NOT_ACCEPTED",
  "EMAIL_UNCONFIRMED",
  "ACCOUNT_LEAVING",
  "FORBIDDEN",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "CONFLICT",
  "PAYLOAD_TOO_LARGE",
  "LINK_DENIED",
  "RATE_LIMITED",
  "DAILY_LIMIT",
  "INTERNAL",
  "UPSTREAM_UNAVAILABLE",
] as const;

export type ApiProblemCode = (typeof apiProblemCodes)[number];

/**
Each code's status and title.
*/
export const API_PROBLEMS = {
  INVALID_REQUEST: {
    status: 400,
    // Owner, 2026-12-07 (#1655): Round 70 #10 words this "{name} isn’t a
    // value we can read.", but a title is fixed per code, so the name goes
    // in `detail`, and only for a parameter the operation declares.
    title: "That isn’t a value we can read.",
  },
  INVALID_TOKEN: { status: 401, title: "No token, or one we don’t know." },
  TOKEN_REVOKED: { status: 401, title: "This token was revoked." },
  TOKEN_EXPIRED: { status: 401, title: "This token expired." },
  // The session codes (design 370): each title is a placeholder until
  // Design words it (#1879), as #1655 did for the token codes.
  AUTH_REQUIRED: { status: 401, title: "Sign in to do this." },
  // Sign-in's one refusal for an unknown address, a wrong password and an
  // account whose purge has started, alike (design 370 §A3).
  CREDENTIALS_REFUSED: {
    status: 401,
    title: "That email and password don’t match.",
  },
  ACCOUNT_UNAVAILABLE: { status: 403, title: "This account is closed." },
  TERMS_NOT_ACCEPTED: { status: 403, title: "Accept the current terms first." },
  EMAIL_UNCONFIRMED: {
    status: 403,
    title: "Confirm your email address first.",
  },
  ACCOUNT_LEAVING: { status: 403, title: "This account is set to be deleted." },
  FORBIDDEN: { status: 403, title: "This account can’t do that." },
  NOT_FOUND: { status: 404, title: "Nothing here." },
  METHOD_NOT_ALLOWED: { status: 405, title: "This API only reads." },
  // Placeholders too (designs 370 and 378, #1879), these three.
  CONFLICT: { status: 409, title: "This changed since you loaded it." },
  PAYLOAD_TOO_LARGE: { status: 413, title: "That request is too large." },
  LINK_DENIED: { status: 422, title: "That link isn’t allowed here." },
  RATE_LIMITED: {
    status: 429,
    title: "Too many requests. Try again in a minute.",
  },
  // Apart from `RATE_LIMITED`, whose wait is a minute (design 379). The app
  // words its own sentence from the problem's `limit`; this title is a
  // placeholder too (#1879).
  DAILY_LIMIT: { status: 429, title: "That’s all for today." },
  INTERNAL: { status: 500, title: "Something broke on our side." },
  UPSTREAM_UNAVAILABLE: {
    status: 503,
    title: "Conditions aren’t available right now.",
  },
} as const satisfies Record<ApiProblemCode, { status: number; title: string }>;
