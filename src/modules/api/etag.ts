/**
 * A token row's 200, made conditional (design 346 §Endpoints): its
 * `ETag` is the body's SHA-256, and a request whose `If-None-Match`
 * names it is answered 304 with no body. It saves the transfer and the
 * caller's parse, not the reads: the answer is made before it is known
 * to be unchanged.
 *
 * `If-None-Match` is compared weakly (RFC 9110 §13.1.2), so the `W/`
 * form the edge's compression makes of a tag still matches, and `*`
 * matches whatever is here.
 */

/**
`bytes` in base64url, unpadded.
*/
function base64Url(bytes: ArrayBuffer): string {
  return btoa(String.fromCodePoint(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/**
Whether `ifNoneMatch` names `etag`: any member of its list, weak or not, or `*`.
*/
export function isEtagMatch(ifNoneMatch: string | null, etag: string): boolean {
  // No header reads as "null", which is no tag.
  return String(ifNoneMatch)
    .split(",")
    .map((member) => member.trim().replace(/^W\//u, ""))
    .some((member) => member === etag || member === "*");
}

/**
 * `sent` with its `ETag`, or the 304 that stands for it when the caller
 * already holds that body. Anything but a 200 is `sent` as it is.
 */
export async function conditional(
  sent: Response,
  ifNoneMatch: string | null,
): Promise<Response> {
  if (sent.status !== 200) return sent;
  const body = await sent.clone().arrayBuffer();
  const etag = `"${base64Url(await crypto.subtle.digest("SHA-256", body))}"`;
  sent.headers.set("etag", etag);
  if (!isEtagMatch(ifNoneMatch, etag)) return sent;
  const headers = new Headers(sent.headers);
  headers.delete("content-type");
  return new Response(undefined, { status: 304, headers });
}
