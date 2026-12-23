import { expect, inject, test } from "vitest";

import {
  type Driver,
  registryOf,
  type Runner,
  runSpec,
  type Spec,
  specsFor,
} from "../../dsl";
import { type Account, signUp } from "./account";
import { callPort } from "./call";
import { closetPort } from "./closet";
import { feedPort } from "./feed";
import { type Home, saveHome } from "./home";
import { launchPort } from "./launch";
import { recordPort } from "./record";
import { runsPort } from "./runs";
import { sessionPort } from "./session";
import { type Weather, weatherFor } from "./world";

/**
 * Where a host's spec runs, by its place in the host's list: a place of
 * its own, a tenth of a degree from the next, so two specs in one host
 * (one D1, one weather cache) never read each other's cached hours.
 * Written at the two decimals a stored place keeps, so Find's stamp is on
 * the place as saved.
 */
function homeOf(index: number): Home {
  return {
    cityLabel: `Acceptance ${String(index + 1)}`,
    lat: (3974 + index * 10) / 100,
    lng: -104.99,
  };
}

/**
A runner made through real sign-up, and the account behind it.
*/
interface SignedUp {
  readonly account: Account;
  readonly runner: Runner;
}

/**
 * A runner made through real sign-up with a home place, each port bound
 * to its module's service layer in the `worker` pool.
 */
export async function signedUp(
  home: Home,
  weather: Weather,
): Promise<SignedUp> {
  const account = await signUp();
  const { userId, handle } = account;
  await saveHome(userId, home);
  return {
    account,
    runner: {
      handle,
      session: sessionPort(account),
      launch: launchPort(userId),
      closet: closetPort(userId),
      runs: runsPort(userId),
      record: recordPort(userId),
      feed: feedPort(userId),
      call: callPort(userId, weather.forecast),
    },
  };
}

/**
 * The in-process API driver (#1039 P0): each port bound to its module's
 * service layer in the `worker` pool, as a runner made through real
 * sign-up with a home place. One per spec, with that spec's weather.
 * What it does not run is design 282's "P0 tier's limits".
 */
function apiDriver(home: Home, weather: Weather): Driver {
  return {
    surface: "api",
    newRunner: async () => {
      const { runner } = await signedUp(home, weather);
      return runner;
    },
    world: weather.world,
  };
}

type DriverOf = (home: Home, weather: Weather) => Driver;

/**
 * One spec, at the `index`th home, against the driver `driverOf` makes
 * for it, with weather of its own that ends with it.
 */
export async function runAt(
  each: Spec,
  index: number,
  driverOf: DriverOf,
): Promise<void> {
  const weather = weatherFor();
  try {
    await runSpec(each, driverOf(homeOf(index), weather), expect);
  } finally {
    weather.restore();
  }
}

/**
 * A host file's whole body: each spec file's default, the ones tagged
 * `api` run as vitest tests against the driver `driverOf` makes for each.
 * One host per feature, so each feature's specs get their own D1 (the
 * pool isolates per file).
 */
export function hostOn(
  defaults: Readonly<Record<string, unknown>>,
  driverOf: DriverOf,
): void {
  const seed = String(inject("acceptanceSeed"));
  const specs = specsFor(registryOf(defaults), "api");
  for (const [index, each] of specs.entries()) {
    test(each.title, async ({ annotate }) => {
      await annotate(`shuffled with seed ${seed} (ACCEPTANCE_SEED replays it)`);
      await expect(runAt(each, index, driverOf)).resolves.toBeUndefined();
    });
  }
}

/**
A host on the in-process API driver.
*/
export function hostOnApi(defaults: Readonly<Record<string, unknown>>): void {
  hostOn(defaults, apiDriver);
}

declare module "vitest" {
  /**
  What `vitest.config.ts`'s acceptance project provides its hosts.
  */
  interface ProvidedContext {
    acceptanceSeed: number;
  }
}
