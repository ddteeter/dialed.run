/**
 * The Call's port over `/v1/call` (design 395): how many verdicts are
 * still to go. The Call for an instant is the in-process port's.
 */
import type { CallPort } from "../../dsl";
import { apiCallSchema } from "../../../src/lib/contracts/api-v1/call";
import type { Read } from "./transport";

export function appCall(read: Read, inProcess: CallPort): CallPort {
  return {
    ...inProcess,
    verdictsToGo: async () => {
      const { data } = apiCallSchema().parse(await read("/v1/call"));
      return data.state === "count" ? data.remaining : undefined;
    },
  };
}
