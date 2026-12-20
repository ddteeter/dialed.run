import { deploymentPosture } from "../src/modules/auth/create-auth";

/**
 * The posture an https deployment's entries hand in: the limits are on.
 * Built on each call, never while a test file is collected (#1844).
 */
export function limitsOn() {
  return deploymentPosture("https://dialed.run").limits;
}

/**
The posture dev and CI hand in, with no https origin: the limits are off.
*/
export function limitsOff() {
  return deploymentPosture(undefined).limits;
}
