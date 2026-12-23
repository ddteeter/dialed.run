import { getPlatformProxy } from "wrangler";

import { keptOpen } from "./kept-open";

/**
 * How long the runtime stays up with nobody using it. Most calls follow
 * another within two seconds; five covers a page load between two.
 */
const IDLE_MS = 5000;

/**
 * Runs `fn` with this checkout's local bindings, the ones the server under
 * test reads: `wrangler.jsonc`'s, over `.wrangler/state`.
 *
 * `getPlatformProxy` starts a whole Workers runtime, a third to half a
 * second on CI, and the suite asks for one more than 600 times a run. So
 * calls that follow each other share it.
 */
export const withLocalBindings = keptOpen(async () => {
  const { env, dispose } = await getPlatformProxy<Env>();
  return { value: env, close: dispose };
}, IDLE_MS);
