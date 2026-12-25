/**
 * The most of a request body the Worker reads (SA-L05), decided before the
 * framework parses it: TanStack Start reads a server function's whole
 * multipart body into a `FormData` before its validator or its sign-in
 * check runs, so a size check on the `File` comes after the bytes are held.
 *
 * Three ceilings. Auth's endpoints (`/api/auth/*`) take small forms only,
 * so their bodies have the smallest, whatever they say they carry. Elsewhere
 * a multipart upload may carry the largest file any upload takes (a run
 * file) with room for its form, and anything else is far smaller. `Content-Length` is a claim, so it is only the
 * early refusal; the body is also counted as it is read
 * (`readCappedBytes`), and either way the answer is a 413.
 *
 * The API side (design 370 §A2) reads a body only for a row that takes
 * one, after its gate, under two ceilings: auth's under `/v1/auth/`, and
 * the non-multipart one elsewhere, since nothing there is multipart. Its
 * 413 is the API's problem, so it is told "too large" and answers itself.
 */
import { readCappedBytes } from "../../../lib/read-capped";
import { maxPhotoBytes } from "../../../lib/photo-constraints";
import { MAX_IMPORT_BYTES } from "../../runs";

const MEGABYTE = 1024 * 1024;

export function multipartBodyLimit(): number {
  return Math.max(MAX_IMPORT_BYTES, maxPhotoBytes()) + MEGABYTE;
}

export const OTHER_BODY_LIMIT = MEGABYTE;

/**
 * Auth's ceiling (owner, 2026-11-21): 8 KiB, several times the largest
 * form the app posts there (sign-up's).
 */
export const AUTH_BODY_LIMIT = 8 * 1024;

/**
Where Better Auth is mounted: every path under it takes auth's ceiling.
*/
const AUTH_PREFIX = "/api/auth/";

/**
Where the API's auth rows sit: every path under it takes auth's ceiling too.
*/
const API_AUTH_PREFIX = "/v1/auth/";

class BodyTooLarge extends Error {}

/**
 * The ceiling for a request: auth's by its path, otherwise by what it says
 * it carries.
 */
export function bodyLimitFor(request: Request): number {
  if (new URL(request.url).pathname.startsWith(AUTH_PREFIX)) {
    return AUTH_BODY_LIMIT;
  }
  // `String(null)` is "null", which is not multipart: no header needs no
  // branch of its own.
  const type = String(request.headers.get("content-type"));
  return type.toLowerCase().startsWith("multipart/form-data")
    ? multipartBodyLimit()
    : OTHER_BODY_LIMIT;
}

/**
The API side's ceiling for a path.
*/
export function apiBodyLimitFor(pathname: string): number {
  return pathname.startsWith(API_AUTH_PREFIX)
    ? AUTH_BODY_LIMIT
    : OTHER_BODY_LIMIT;
}

/**
`request`'s body, read under `limit`; or `undefined` once it passes it.
*/
async function cappedBody(
  request: Request,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    return await readCappedBytes(request, limit, () => new BodyTooLarge());
  } catch (error) {
    if (error instanceof BodyTooLarge) return undefined;
    throw error;
  }
}

/**
 * The request the app reads, its body read under the ceiling, or the 413
 * that answers it instead. A request with no body passes as it is.
 */
export async function boundedRequest(
  request: Request,
): Promise<Request | Response> {
  if (request.body === null) return request;
  const body = await cappedBody(request, bodyLimitFor(request));
  return body === undefined
    ? new Response("Request body too large", { status: 413 })
    : new Request(request, { method: request.method, body });
}

/**
 * An API request's body, read under the API side's ceiling for its path;
 * or `undefined` once it passes it. No body reads as no bytes.
 */
export function apiRequestBody(
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  return cappedBody(request, apiBodyLimitFor(new URL(request.url).pathname));
}
