/**
 * `GET /v1/meta` (design 346): what a caller reads before anything else,
 * with no token. A member this schema does not name is dropped, not
 * refused: a client built today still reads the body a later deploy sends.
 */
import { z } from "zod";

/**
The API's version: the `/v1/` in every path.
*/
export const API_VERSION = 1;

/**
The longest an app version is written: three numbers and their dots.
*/
const APP_VERSION_MAX = 20;

export const apiMetaSchema = z.object({
  apiVersion: z.literal(API_VERSION),
  // Below it, the app shows only its update screen (D-255). Optional, so
  // a deploy may stop sending it.
  minimumAppVersion: z
    .string()
    .max(APP_VERSION_MAX)
    .regex(/^\d+\.\d+\.\d+$/u)
    .optional(),
});

export type ApiMeta = z.infer<typeof apiMetaSchema>;
