import { tanstackStartCookies } from "better-auth/tanstack-start";

import { env } from "../../env";
import { createAuth, googleCredentials } from "./create-auth";
import { sessionGates, sharedParts } from "./instance-parts";
import { WEB_SESSION } from "./session-life";

/**
 * The app auth instance. Server-side only — never import from client code.
 * What it shares with the API's instance is `./instance-parts`'.
 */
export const auth = createAuth({
  ...sharedParts(),
  secret: env.BETTER_AUTH_SECRET,
  // The deployment's own origin (OPS-4): callbacks are built from it, and
  // its scheme decides secure cookies and rate limiting. `createAuth`
  // refuses to build on an origin that would leave both off by mistake.
  baseUrl: env.BETTER_AUTH_URL,
  google: googleCredentials(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
  // TanStack Start's cookie writes, then the gates both instances keep.
  plugins: [tanstackStartCookies(), ...sessionGates()],
  // A week, renewed daily, no cap (design 370 §A3).
  session: WEB_SESSION,
});
