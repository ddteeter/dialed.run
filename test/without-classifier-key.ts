import { afterEach, beforeEach } from "vitest";

import { env } from "../src/env";

/**
 * Runs each test of the file as a deployment with no classifier key: an
 * upload's screening waits, as it does where none is set, and no photo
 * is sent out (`platform/refuse-network.ts`). A test that means to screen
 * hands in its own `Classify`.
 */
export function withoutClassifierKey(): void {
  const key: unknown = env.OPENAI_API_KEY;
  beforeEach(() => {
    Reflect.deleteProperty(env, "OPENAI_API_KEY");
  });
  afterEach(() => {
    Reflect.set(env, "OPENAI_API_KEY", key);
  });
}
