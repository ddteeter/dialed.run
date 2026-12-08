/**
 * `GET /v1/meta` (design 346): what a caller reads before anything else,
 * with no token. #765 adds `minimumAppVersion` as an optional member.
 */
import { z } from "zod";

/**
The API's version: the `/v1/` in every path.
*/
export const API_VERSION = 1;

export const apiMetaSchema = z.strictObject({
  apiVersion: z.literal(API_VERSION),
});

export type ApiMeta = z.infer<typeof apiMetaSchema>;
