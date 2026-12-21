import type { Driver, Runner, WorldPort } from "../../dsl";
import { httpCloset } from "./closet";
import { readToken } from "./token";
import { inProcess, reader } from "./transport";

/**
A runner made through real sign-up, and the account id behind it.
*/
interface MadeRunner {
  readonly userId: string;
  readonly runner: Runner;
}

/**
 * The HTTP driver (#1039 P1, design 371 B3): a runner made as the API
 * driver makes one, holding a read token, whose reads go over `/v1`.
 * Every step `/v1` cannot make yet is the in-process driver's, composed
 * here and listed in `notYetOnHttp` (`acceptance/behaviours.ts`).
 *
 * The runner and the world are handed in, by the host that runs both
 * drivers: one driver never imports another's (`drivers-meet-at-the-dsl`).
 */
export function httpDriver(
  signedUp: () => Promise<MadeRunner>,
  world: WorldPort,
): Driver {
  return {
    surface: "api",
    newRunner: async () => {
      const { userId, runner } = await signedUp();
      const read = reader(inProcess, await readToken(userId));
      return { ...runner, closet: httpCloset(read, runner.closet) };
    },
    world,
  };
}
