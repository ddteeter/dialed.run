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

/**
What no surface has: a piece to open, or a runner signed in.
*/
const NONE = () => Promise.resolve(undefined);

/**
What the app opens to for nobody.
*/
const NO_LAUNCH = {
  open: () =>
    Promise.resolve({
      isConfirmed: false,
      gate: "needs-handle" as const,
      temperature: "f" as const,
      distance: "mi" as const,
      isOnboarding: true,
    }),
};

const NULL_READ = { readId: "null-read", state: "missed" as const };

/**
What a closet that knows nothing answers of a link's read and a piece's bands.
*/
const NOTHING_KNOWN = {
  linkRead: () => Promise.resolve(NULL_READ),
  bandsWorn: NONE,
};

/**
What a runner with no kits and no record is told of them.
*/
const NO_KITS = {
  picker: NONE,
  suggested: NONE,
  openKit: NONE,
  history: NOTHING,
  openRun: NONE,
};
const NO_RECORD = {
  inBand: () => Promise.resolve({ verdicts: [], kitIds: [] }),
  ofKit: NOTHING,
  wearOf: () => Promise.resolve({ worn: 0, total: 0 }),
};

const nullRunner: Runner = {
  handle: "null-runner",
  session: {
    signIn: yes(undefined),
    signOut: yes(undefined),
    signedInAs: NONE,
  },
  launch: NO_LAUNCH,
  closet: {
    addPiece: yes({ pieceId: "null-piece" }),
    retirePiece: yes(undefined),
    pieces: NOTHING,
    openPiece: NONE,
    pasteLink: yes(NULL_READ),
    ...NOTHING_KNOWN,
  },
  runs: {
    logRun: yes({ runId: "null-run" }),
    sendWorkout: yes({ runId: "null-run", wasThere: false }),
    wear: yes({ kitId: "null-kit" }),
    giveVerdict: yes(undefined),
    ...NO_KITS,
  },
  record: NO_RECORD,
  feed: { follow: yes(undefined), following: NOTHING },
  call: { forHour: NO_CALL, verdictsToGo: NONE },
};

const REFUSED = () => Promise.resolve(refused("forbidden"));

const refusingRunner: Runner = {
  handle: "refusing-runner",
  session: { signIn: REFUSED, signOut: REFUSED, signedInAs: NONE },
  launch: NO_LAUNCH,
  closet: {
    addPiece: REFUSED,
    retirePiece: REFUSED,
    pieces: NOTHING,
    openPiece: NONE,
    pasteLink: REFUSED,
    ...NOTHING_KNOWN,
  },
  runs: {
    logRun: REFUSED,
    sendWorkout: REFUSED,
    wear: REFUSED,
    giveVerdict: REFUSED,
    ...NO_KITS,
  },
  record: NO_RECORD,
  feed: { follow: REFUSED, following: NOTHING },
  call: { forHour: NO_CALL, verdictsToGo: NONE },
};

export const nullDriver: Pick<Driver, "newRunner" | "world"> = {
  newRunner: () => Promise.resolve(nullRunner),
  world: NOWHERE,
};

export const refusingDriver: Pick<Driver, "newRunner" | "world"> = {
  newRunner: () => Promise.resolve(refusingRunner),
  world: NOWHERE,
};
