/**
 * The device's zone for the request being answered (#1110).
 *
 * `src/server.ts` opens one scope per request with the request's `Cookie`
 * header, and `viewerZone` reads it back, so every own time on every
 * screen falls back to the browser's zone without each server function
 * carrying it down. Work with no request (a cron, a queue consumer) has no
 * scope and reads none: no browser is behind it.
 *
 * **Only the viewer's own times may read it.** The cookie is the device
 * of whoever made the request, so a time the Desk writes about a runner
 * reads `homeZoneOnly` instead: the operator's browser is not the
 * runner's.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { zoneFromCookieHeader } from "../../lib/zone-cookie";

const zones = /*#__PURE__*/ new AsyncLocalStorage<{
  readonly device: string | undefined;
}>();

/**
 * Run `work` as one request whose device zone is the `Cookie` header's.
 */
export function inDeviceZone<T>(cookieHeader: string | null, work: () => T): T {
  return zones.run({ device: zoneFromCookieHeader(cookieHeader) }, work);
}

/**
 * The zone of the device the request came from, or none: outside a request,
 * or a request whose browser has not written it yet.
 */
export function requestDeviceZone(): string | undefined {
  return zones.getStore()?.device;
}
