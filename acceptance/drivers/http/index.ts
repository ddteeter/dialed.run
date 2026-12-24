import type { Driver, Runner, WorldPort } from "../../dsl";
import { appCall } from "./call";
import { appCloset, tokenCloset } from "./closet";
import { appLaunch } from "./launch";
import { appFeed } from "./feed";
import { appRecord } from "./record";
import { appRuns, tokenRuns } from "./runs";
import { type Credentials, httpSession } from "./session";
import { readToken } from "./token";
import {
  inProcess,
  reader,
  signInOver,
  type Transport,
  writer,
} from "./transport";

/**
A runner made through real sign-up, and the account behind it.
*/
interface MadeRunner {
  readonly account: Credentials & { readonly userId: string };
  readonly runner: Runner;
}

const OCTET = 256;

/**
Addresses in the range kept for tests (RFC 2544), one for each runner made.
*/
function* testAddresses(): Generator<string, never> {
  for (let made = 1; ; made += 1) {
    const third = Math.floor(made / OCTET) % OCTET;
    yield `198.18.${String(third)}.${String(made % OCTET)}`;
  }
}

const addresses = testAddresses();

/**
 * Who asks `/v1`: the app, on a session it signed in for, or a runner's
 * own tool, with a personal token.
 */
export type HttpCaller = "app" | "token";

/**
 * The HTTP driver (#1039 P1, designs 371 and 395): a runner made as the
 * API driver makes one, whose steps go over `/v1` as `caller` makes them.
 * A step that caller cannot make is the in-process driver's, composed
 * here; one neither can make is in `notYetOnHttp`
 * (`acceptance/behaviours.ts`).
 *
 * The runner and the world are handed in, by the host that runs both
 * drivers: one driver never imports another's (`drivers-meet-at-the-dsl`).
 * `transport` carries the spec's own steps. The app's sign-in for a new
 * runner is not one of them, so it goes round it: an operation a spec
 * asks is told from one its setup does.
 */
export function httpDriver(
  signedUp: () => Promise<MadeRunner>,
  world: WorldPort,
  caller: HttpCaller,
  transport: Transport = inProcess,
): Driver {
  return {
    surface: "api",
    newRunner: async () => {
      const { account, runner } = await signedUp();
      const signsIn = { ...account, address: addresses.next().value };
      const session = httpSession(transport, signsIn);
      if (caller === "token") {
        const read = reader(transport, await readToken(account.userId));
        return {
          ...runner,
          session,
          closet: tokenCloset(read, runner.closet),
          runs: tokenRuns(read, runner.runs),
        };
      }
      const bearer = await signInOver(inProcess, signsIn);
      const read = reader(transport, bearer);
      const write = writer(transport, bearer);
      return {
        ...runner,
        session,
        launch: appLaunch(read),
        closet: appCloset(read, write, runner.closet),
        runs: appRuns(read, write, runner.runs),
        record: appRecord(read),
        feed: appFeed(read, runner.feed),
        call: appCall(read, runner.call),
      };
    },
    world,
  };
}
