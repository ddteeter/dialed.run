/**
 * The Call's server functions (design 361). Route files import from here;
 * the work is `call/ops`'s, which the app's `/v1/call` calls too, so this
 * file is glue: the gate and the parse.
 */
import { createServerFn } from "@tanstack/react-start";

import { requireUserId } from "../auth";
import { requestDeviceZone } from "../notifications";
import { callAskSchema } from "./ask";
import { callTabNow } from "./ops";

/**
 * The Call tab for the hour and effort asked (`/call`'s search params):
 * C0b below the threshold, else the Call.
 */
export const callTabQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => callAskSchema.parse(input))
  .handler(async ({ data }) =>
    callTabNow(await requireUserId(), data, requestDeviceZone()),
  );
