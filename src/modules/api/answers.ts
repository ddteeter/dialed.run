/**
 * What a row's `run` may answer besides a body and `NOT_FOUND` (design
 * 370 §A3): a forwarded sign-in's refusal, and a body with the session's
 * bearer beside it. Apart from `./operations`, which turns them into
 * results, so the forwarder that makes them imports no table.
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

  constructor(code: ForwardRefusal) {
    this.code = code;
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
