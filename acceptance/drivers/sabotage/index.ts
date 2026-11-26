import {
  accepted,
  type Driver,
  refused,
  type Result,
  type Runner,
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
};

export const nullDriver: Pick<Driver, "newRunner"> = {
  newRunner: () => Promise.resolve(nullRunner),
};

export const refusingDriver: Pick<Driver, "newRunner"> = {
  newRunner: () => Promise.resolve(refusingRunner),
};
