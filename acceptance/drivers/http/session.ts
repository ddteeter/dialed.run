/**
 * The session port over `/v1` (design 395): the app's sign-in, its
 * session and its sign-out, holding the bearer sign-in answered.
 */
import { attempt, refused, type Refusal, type SessionPort } from "../../dsl";
import {
  apiSessionViewSchema,
  apiSignedOutSchema,
} from "../../../src/lib/contracts/api-v1/auth";
import {
  ProblemAnswered,
  reader,
  refusalOf,
  signInOver,
  type Transport,
  writer,
} from "./transport";

/**
A runner's account, as the app signs in to it.
*/
export interface Credentials {
  readonly handle: string;
  readonly email: string;
  readonly password: string;
}

/**
Credentials, and the address the runner signs in from.
*/
export type SignsIn = Credentials & { readonly address: string };

/**
A session that is over, or never was, as a refusal; anything else is none.
*/
function signedOutOf(error: unknown): Refusal | undefined {
  return error instanceof ProblemAnswered && error.code === "AUTH_REQUIRED"
    ? refused("forbidden")
    : undefined;
}

export function httpSession(
  transport: Transport,
  { handle, email, password, address }: SignsIn,
): SessionPort {
  let bearer = "";
  return {
    signIn: (which) =>
      attempt(async () => {
        const tried = which === "own" ? password : `not-${password}`;
        bearer = await signInOver(transport, {
          email,
          password: tried,
          address,
        });
      }, refusalOf),
    signOut: () =>
      attempt(async () => {
        apiSignedOutSchema().parse(
          await writer(transport, bearer)("/v1/auth/sign-out"),
        );
      }, refusalOf),
    signedInAs: async () => {
      const asked = await attempt(async () => {
        const { user } = apiSessionViewSchema().parse(
          await reader(transport, bearer)("/v1/session"),
        );
        return user.email;
      }, signedOutOf);
      if (!asked.ok) return;
      return asked.value === email ? handle : asked.value;
    },
  };
}
