/**
 * What a row's `run` may answer besides a body and `NOT_FOUND` (design
 * 370 §A3): a forwarded sign-in's refusal, a body with the session's
 * bearer beside it, and a response a module made whole (design 374).
 * Apart from `./operations`, which turns them into results, so the
 * forwarder that makes them imports no table.
 */
import type { ApiProblemCode } from "../../lib/contracts/api-v1/problems";

/**
 * The refusals a forwarded sign-in can come back with, each a code of
 * the catalog (design 370 §A3).
 */
export type ForwardRefusal = Extract<
  ApiProblemCode,
  "CREDENTIALS_REFUSED" | "RATE_LIMITED" | "ACCOUNT_UNAVAILABLE"
>;

/**
 * What a row's `run` answers for a refusal it was handed by what it
 * forwarded to: the catalog's code, never the far side's words.
 */
export class Refused {
  readonly code: ForwardRefusal;
  /**
  How many seconds until a limit lets the caller try again, when it said.
  */
  readonly retryAfterS: number | undefined;

  constructor(code: ForwardRefusal, retryAfterS?: number) {
    this.code = code;
    this.retryAfterS = retryAfterS;
  }
}

/**
 * What a row's `run` answers for a response a module made whole (the
 * closet photo, design 374): bytes and headers the web serves the same
 * way, sent as they are and never parsed as JSON.
 */
export class Served {
  readonly response: Response;

  constructor(response: Response) {
    this.response = response;
  }
}

/**
 * What a row's `run` answers for a session it made: the body, parsed by
 * the row's schema as any other, and the session's bearer, sent as a
 * header and never in the body.
 */
export class WithBearer {
  readonly body: unknown;
  readonly token: string;

  constructor(body: unknown, token: string) {
    this.body = body;
    this.token = token;
  }
}
