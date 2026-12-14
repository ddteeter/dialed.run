/**
 * Where the request being answered was placed (design 370 §A4): one
 * scope per request, opened by `src/server.ts` from the Worker's own
 * request before it is dispatched to either side, and read back by the
 * sign-up hooks (`./access-hook`).
 *
 * The placement is read once, from Cloudflare's `cf` on that request
 * (`blockedRegionOf`: the edge writes it and a client cannot, and no
 * header is read), so whatever Better Auth is handed later, a copy of
 * the request or a request made here, answers from the same placement.
 * A request with no `cf` (local dev) is placed nowhere, which is not
 * blocked. Work with no request has no scope at all.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import {
  blockedRegionOf,
  type BlockedRegion,
} from "../../../lib/contracts/access";

export interface Placement {
  /**
  The blocked state the request came from, or none.
  */
  readonly blockedRegion: BlockedRegion | undefined;
}

/**
 * Where a gate places a sign-up. `from-the-request` reads the scope
 * `inPlacement` opened, and refuses a sign-up outside any. The other
 * value places a sign-up nowhere; only a test, or the acceptance suite's
 * driver, may build a gate with it
 * (`test/architecture/sign-up-placement.test.ts`).
 */
export type SignUpPlacement = "from-the-request" | "none-in-tests";

const placements = /*#__PURE__*/ new AsyncLocalStorage<Placement>();

/**
Run `work` as the request `request`, placed where its `cf` says.
*/
export function inPlacement<T>(request: Request, work: () => T): T {
  return placements.run({ blockedRegion: blockedRegionOf(request) }, work);
}

/**
The placement of the request being answered, or none outside any.
*/
export function requestPlacement(): Placement | undefined {
  return placements.getStore();
}
