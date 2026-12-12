import { deploymentPosture } from "../src/modules/auth/create-auth";

/**
The posture an https deployment's entries hand in: the limits are on.
*/
export const LIMITS_ON = deploymentPosture("https://dialed.run").limits;

/**
The posture dev and CI hand in, with no https origin: the limits are off.
*/
export const LIMITS_OFF = deploymentPosture(undefined).limits;
