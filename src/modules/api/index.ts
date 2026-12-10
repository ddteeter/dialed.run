/**
 * The read API (design 346): `api.dialed.run`'s `GET /v1/…`. Only the
 * Worker's entry imports it.
 */
export { dispatchOf } from "./dispatch";
export { OPERATIONS } from "./operations";
export { serveApi } from "./serve";
