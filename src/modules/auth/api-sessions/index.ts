/**
 * `auth/api-sessions` (design 370 §A3): the app's sessions on the API's
 * host — its own instance, its bearer, its gate. Its own door, as
 * `auth/api-tokens` has, since auth's barrel reaches TanStack Start and
 * its parent door is pinned.
 */
export { apiAuth } from "./instance";
export { apiSessionGate, endApiSession, endApiSessionOf } from "./gate";
