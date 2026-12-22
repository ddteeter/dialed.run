/**
 * The session port over the web's own auth instance, asked as the browser
 * asks it: Better Auth's endpoints at `/api/auth`, with the site's
 * `Origin`, holding the cookie sign-in set.
 */
import { z } from "zod";

import { accepted, refused, type SessionPort } from "../../dsl";
import type { Account } from "./account";

const UNAUTHORIZED = 401;

/**
A session's runner, or a body that names none.
*/
const signedIn = z.object({ user: z.object({ email: z.string() }) });

/**
The cookies an answer set, as the next request sends them.
*/
function cookiesOf(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1).join(""))
    .join("; ");
}

/**
An answer that is neither yes nor a refusal the port knows fails the spec.
*/
function succeeded(response: Response): Response {
  if (response.ok) return response;
  throw new Error(`auth answered ${String(response.status)}`);
}

export function sessionPort(account: Account): SessionPort {
  const { auth, email, handle, password } = account;
  const site = new URL(auth.options.baseURL).origin;
  let cookie = "";

  function ask(path: string, body?: object): Promise<Response> {
    const headers = {
      cookie,
      origin: site,
      "content-type": "application/json",
    };
    return auth.handler(
      new Request(
        `${site}/api/auth/${path}`,
        body === undefined
          ? { headers }
          : { method: "POST", headers, body: JSON.stringify(body) },
      ),
    );
  }

  return {
    signIn: async (which) => {
      const tried = which === "own" ? password : `not-${password}`;
      const response = await ask("sign-in/email", { email, password: tried });
      if (response.status === UNAUTHORIZED) return refused("forbidden");
      cookie = cookiesOf(succeeded(response));
      return accepted(undefined);
    },
    signOut: async () => {
      succeeded(await ask("sign-out", {}));
      return accepted(undefined);
    },
    signedInAs: async () => {
      const response = succeeded(await ask("get-session"));
      const session = signedIn.safeParse(await response.json());
      const signedInEmail = session.data?.user.email;
      return signedInEmail === email ? handle : signedInEmail;
    },
  };
}
