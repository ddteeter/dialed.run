/**
 * The read API (design 346): `api.dialed.run`'s `GET /v1/…`. Only the
 * Worker's entry imports it.
 */
export { apiDeps } from "./deps";
export { dispatchOf } from "./dispatch";
export { serveApi } from "./serve";
