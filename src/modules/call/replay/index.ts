/**
 * The door of `call/replay`: the release check for every scorer version
 * (design 194, "Engine releases"), and the seeded histories it replays
 * over until real logged Calls exist.
 */
export { casesFrom, type ReplayCase } from "./case";
export { releaseCheck } from "./release";
export { syntheticPersonas } from "./synthetic";
