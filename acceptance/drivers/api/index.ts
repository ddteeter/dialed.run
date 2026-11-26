import { expect, inject, test } from "vitest";

import { type Driver, registryOf, runSpec, specsFor } from "../../dsl";
import { signUp } from "./account";
import { closetPort } from "./closet";
import { feedPort } from "./feed";
import { runsPort } from "./runs";

/**
 * The in-process API driver (#1039 P0): each port bound to its module's
 * service layer in the `worker` pool, as a runner made through real
 * sign-up. What it does not run is design 282's "P0 tier's limits".
 */
const apiDriver: Driver = {
  surface: "api",
  newRunner: async () => {
    const { userId, handle } = await signUp();
    return {
      handle,
      closet: closetPort(userId),
      runs: runsPort(userId),
      feed: feedPort(userId),
    };
  },
};

/**
 * A host file's whole body: each spec file's default, the ones tagged
 * `api` run as vitest tests against the API driver. One host per feature,
 * so each feature's specs get their own D1 (the pool isolates per file).
 */
export function hostOnApi(defaults: Readonly<Record<string, unknown>>): void {
  const seed = String(inject("acceptanceSeed"));
  const specs = specsFor(registryOf(defaults), "api");
  for (const each of specs) {
    test(each.title, async ({ annotate }) => {
      await annotate(`shuffled with seed ${seed} (ACCEPTANCE_SEED replays it)`);
      await expect(runSpec(each, apiDriver, expect)).resolves.toBeUndefined();
    });
  }
}

declare module "vitest" {
  /**
  What `vitest.config.ts`'s acceptance project provides its hosts.
  */
  interface ProvidedContext {
    acceptanceSeed: number;
  }
}
