/**
 * The read API's origin (design 346, the iOS plan's API-05): the host
 * `wrangler.jsonc`'s `routes` attaches beside the app's, which serves
 * `/v1/*` and nothing else of the Worker's.
 *
 * In `lib`, beside `./public-origin`'s `PUBLIC_ORIGIN`, because the
 * Worker's entry, `modules/api` and `test/bindings-conformance.test.ts`
 * all read it, and the conformance test fails when the routes name any
 * other host (law 10).
 */
export const API_ORIGIN = "https://api.dialed.run";
