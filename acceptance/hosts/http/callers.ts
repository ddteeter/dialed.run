import { describe } from "vitest";

import { hostOn, signedUp } from "../../drivers/api";
import { type HttpCaller, httpDriver } from "../../drivers/http";
import type { Transport } from "../../drivers/http/transport";

/**
 * The features the HTTP driver runs, and as which of the API's callers
 * (design 395): one host file each, and what
 * `acceptance/hosts/coverage/operations.host.ts` runs to learn which
 * operations the specs ask. A caller is left out where every step would
 * be the in-process driver's.
 */
export const HTTP_CALLERS = {
  closet: ["app", "token"],
  countdown: ["app"],
  feed: ["app"],
  health: ["app"],
  kit: ["app"],
  launch: ["app"],
  runs: ["token"],
  session: ["app"],
  verdict: ["app", "token"],
} as const satisfies Readonly<Record<string, readonly HttpCaller[]>>;

/**
The HTTP driver as `caller`, for a host's spec at its home and in its weather.
*/
export function httpDriverAs(caller: HttpCaller, transport?: Transport) {
  return (...[home, weather]: Parameters<typeof signedUp>) =>
    httpDriver(() => signedUp(home, weather), weather.world, caller, transport);
}

/**
A host file's whole body: the feature's specs, as each caller it has.
*/
export function hostOnHttp(
  feature: keyof typeof HTTP_CALLERS,
  defaults: Readonly<Record<string, unknown>>,
): void {
  const callers: readonly HttpCaller[] = HTTP_CALLERS[feature];
  for (const caller of callers) {
    describe(`as the ${caller}`, () => {
      hostOn(defaults, httpDriverAs(caller));
    });
  }
}
