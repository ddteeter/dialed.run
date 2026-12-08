/**
 * `GET /v1/meta` (design 346): what a caller reads before anything else,
 * with no token. #765 adds `minimumAppVersion` as an optional member, so
 * a member this schema does not name is dropped, not refused: a client
 * built today still reads the body that deploy sends.
 */
import { z } from "zod";

/**
The API's version: the `/v1/` in every path.
*/
export const API_VERSION = 1;

export const apiMetaSchema = z.object({
  apiVersion: z.literal(API_VERSION),
});

export type ApiMeta = z.infer<typeof apiMetaSchema>;
