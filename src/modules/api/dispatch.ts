/**
 * Which side of the Worker a request is for, and what it may see there
 * (design 346 §Host and dispatch, the iOS plan's API-05).
 *
 * - The API's host, on any port (Cloudflare proxies HTTPS on several),
 *   is `api`, and the request goes on without its `Cookie` header.
 * - The configured origin's host is `app`, and the request goes on
 *   without its `Authorization` header. So a session cookie is read on
 *   the app's host alone and a token on the API's alone: "read-only is
 *   structural" for `drn_` tokens.
 * - Any other host is `refuse`: never the app.
 * - When the configured origin is plain `http` to a local host (dev and
 *   e2e), `/v1/…` on it is `api` too, so they reach the API with no
 *   second host. The mount reads the configured origin, never the
 *   request's URL, so no `https` deployment has it.
 */
import { API_ORIGIN } from "../../lib/api-origin";
import { isLocalHttpOrigin } from "../../lib/local-hosts";

export type Side =
  | { readonly side: "api"; readonly request: Request }
  | { readonly side: "app"; readonly request: Request }
  | { readonly side: "refuse" };

/**
The path every API operation sits under.
*/
const API_PATH = "/v1/";

/**
 * `request` without the header `name`. A request that has none is handed
 * on as it is; the body, if any, goes with the copy.
 */
function without(request: Request, name: string): Request {
  if (!request.headers.has(name)) return request;
  const headers = new Headers(request.headers);
  headers.delete(name);
  return new Request(request, { headers });
}

/**
 * The side `request` is for, under `configuredOrigin` (the deployment's
 * `BETTER_AUTH_URL`). With none configured, auth refuses to start
 * (`auth/create-auth.ts`), and every host but the API's goes to the app
 * as before this split, which then says so.
 */
export function dispatchOf(
  request: Request,
  configuredOrigin: string | undefined,
): Side {
  const url = new URL(request.url);
  // Built only for the side it goes to: a copy takes the original's body.
  const toApi = (): Side => ({
    side: "api",
    request: without(request, "cookie"),
  });
  if (url.hostname === new URL(API_ORIGIN).hostname) return toApi();
  if (configuredOrigin !== undefined) {
    if (url.hostname !== new URL(configuredOrigin).hostname) {
      return { side: "refuse" };
    }
    if (
      isLocalHttpOrigin(configuredOrigin) &&
      url.pathname.startsWith(API_PATH)
    ) {
      return toApi();
    }
  }
  return { side: "app", request: without(request, "authorization") };
}
