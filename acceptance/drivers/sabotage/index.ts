import {
  accepted,
  type Driver,
  refused,
  type Result,
  type Runner,
  type WorldPort,
} from "../../dsl";

/**
 * Two drivers no spec may pass against (#1039 group 5), so a spec that
 * asserts nothing the system decides is caught: the null driver says yes
 * to every write and remembers none of them, and the refusing driver
 * refuses every write. `test/architecture/acceptance-sabotage.test.ts`
 * runs the whole registry against both. Neither needs a Worker.
 */

const NOTHING = () => Promise.resolve([]);

/**
A Call that knows nothing: the same answer for every runner and hour.
*/
const NO_CALL = () =>
  Promise.resolve({
    confidence: "best-guess" as const,
    verdictsSoFar: 0,
    kit: [],
    cohortRunners: [],
  });

/**
A world in which nothing a driver arranges happens.
*/
const NOWHERE: WorldPort = {
  weatherHolds: () => Promise.resolve(),
  nightPasses: () => Promise.resolve(),
};

/**
A write that says yes with this value, whatever it was asked.
*/
function yes<T>(value: T): () => Promise<Result<T>> {
  return () => Promise.resolve(accepted(value));
}

const nullRunner: Runner = {
  handle: "null-runner",
  closet: {
    addPiece: yes({ pieceId: "null-piece" }),
    retirePiece: yes(undefined),
    pieces: NOTHING,
  },
  runs: {
    logRun: yes({ runId: "null-run" }),
    wear: yes({ kitId: "null-kit" }),
    giveVerdict: yes(undefined),
    history: NOTHING,
  },
  feed: { follow: yes(undefined), following: NOTHING },
  call: { forHour: NO_CALL },
};

const REFUSED = () => Promise.resolve(refused("forbidden"));

const refusingRunner: Runner = {
  handle: "refusing-runner",
  closet: { addPiece: REFUSED, retirePiece: REFUSED, pieces: NOTHING },
  runs: {
    logRun: REFUSED,
    wear: REFUSED,
    giveVerdict: REFUSED,
    history: NOTHING,
  },
  feed: { follow: REFUSED, following: NOTHING },
  call: { forHour: NO_CALL },
};

export const nullDriver: Pick<Driver, "newRunner" | "world"> = {
  newRunner: () => Promise.resolve(nullRunner),
  world: NOWHERE,
};

export const refusingDriver: Pick<Driver, "newRunner" | "world"> = {
  newRunner: () => Promise.resolve(refusingRunner),
  world: NOWHERE,
};
