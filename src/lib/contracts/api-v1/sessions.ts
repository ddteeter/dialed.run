/**
 * The `session` scheme's words (design 370 §A2): which of the request
 * gates a session row asks, and what that gate answers. Here, beside the
 * problem codes, so the API's frame and the auth side that builds the
 * gate (A3) read one shape, and neither imports the other.
 */
import type { ApiProblemCode } from "./problems";

/**
 * The request gates a session row may name: those that answer a runner's
 * id or refuse (`modules/auth/request-gates.ts`). A row that writes what
 * other runners can see names `verifiedUserId`, as a server function would.
 * `requireUserIdWhileLeaving` holds any session a purge has not reached,
 * for a row every signed-in runner keeps, as sign-out is on the web.
 */
export type SessionGateName =
  | "requireUserId"
  | "verifiedUserId"
  | "requireUserIdBeforeTerms"
  | "requireUserIdWhileLeaving";

/**
 * Why a session is refused: each is one of the API's problem codes, as a
 * token's refusals are.
 */
export type SessionRefusal = Extract<
  ApiProblemCode,
  | "AUTH_REQUIRED"
  | "TERMS_NOT_ACCEPTED"
  | "EMAIL_UNCONFIRMED"
  | "ACCOUNT_LEAVING"
  | "FORBIDDEN"
>;

/**
 * Who a session row's handler acts for, and the session's own row, which
 * sign-out ends.
 */
export interface ApiSession {
  readonly userId: string;
  readonly sessionId: string;
}

/**
 * A session gate's answer, by value: the session it held, or why not.
 * `hasCredentials` is false when the request carried no `Authorization`
 * header at all, so a 401's challenge is a bare `Bearer`.
 */
export type SessionAnswer =
  | { readonly held: true; readonly session: ApiSession }
  | {
      readonly held: false;
      readonly refusal: SessionRefusal;
      readonly hasCredentials: boolean;
    };

/**
 * What each gate can refuse, in the order it asks (`modules/auth`'s
 * request gates): the OpenAPI document's word for a session row's 401s
 * and 403s. Built on call. `test/api/session-gate-refusals.test.ts`
 * drives every gate through every refusal and holds this to what each
 * one answered.
 */
export function sessionGateRefusals(): Readonly<
  Record<SessionGateName, readonly SessionRefusal[]>
> {
  const held = ["AUTH_REQUIRED", "ACCOUNT_LEAVING"] as const;
  return {
    requireUserId: [...held, "TERMS_NOT_ACCEPTED"],
    verifiedUserId: [
      ...held,
      "TERMS_NOT_ACCEPTED",
      "EMAIL_UNCONFIRMED",
      "FORBIDDEN",
    ],
    requireUserIdBeforeTerms: held,
    requireUserIdWhileLeaving: ["AUTH_REQUIRED"],
  };
}
