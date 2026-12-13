/**
 * What each refusal a request gate throws answers on the API (design 370
 * §A3): one problem code per class `../auth-error` declares. A throw this
 * table does not name is not a refusal: the gate throws it on, and the
 * frame reports it as a 500, never a 401 a caller could read as "sign in
 * again". The problem's title is the catalog's, never the error's message.
 *
 * `test/auth/api-sessions.test.ts` reads every class `../auth-error`
 * exports and fails on one this table leaves out.
 */
import type { SessionRefusal } from "../../../lib/contracts/api-v1/sessions";
import {
  AccountLeavingError,
  AuthRequiredError,
  EmailUnconfirmedError,
  SystemAccountError,
  TermsNotAcceptedError,
} from "../auth-error";

/**
 * Each class beside its code. By class, not by the error's `code`: on the
 * server the prototype is whole, and a class names the gate's own throw
 * where a `code` could be any error's.
 */
const REFUSALS: readonly (readonly [new () => Error, SessionRefusal])[] = [
  [AuthRequiredError, "AUTH_REQUIRED"],
  [TermsNotAcceptedError, "TERMS_NOT_ACCEPTED"],
  [EmailUnconfirmedError, "EMAIL_UNCONFIRMED"],
  [AccountLeavingError, "ACCOUNT_LEAVING"],
  [SystemAccountError, "FORBIDDEN"],
];

/**
The code a gate's refusal answers, or `undefined` for any other throw.
*/
export function refusalOf(error: unknown): SessionRefusal | undefined {
  return REFUSALS.find(([refusal]) => error instanceof refusal)?.[1];
}
