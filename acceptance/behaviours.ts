import type { Runner } from "./dsl";

/**
 * The behaviour catalog (#1039 §6): each id names one thing a runner sees,
 * in one line drawn from the logging loop (`docs/product.md` §The v1
 * logging loop) and the journeys' `Covers:` lines. Every id is covered by
 * exactly one spec's `Covers:` line, and a spec cites only ids from here
 * (`test/architecture/acceptance-catalog.test.ts`). A journey keeps citing
 * screen ids; it never cites one of these.
 */
export const behaviours = {
  "closet.add-piece": "A piece added to the closet is in it, untried (F, C).",
  "closet.piece-needs-a-name":
    "A piece with no name is refused at its name (F).",
  "closet.retired-keeps-its-miles":
    "A retired piece stays in the closet, marked retired, with its runs and its miles: retire, don't delete (Y).",
  "runs.log-by-hand":
    "A run entered by hand is in the runner's runs with its distance and time, and no verdict yet (R1, R).",
  "verdict.on-the-run":
    "A verdict given on a kit is its run's verdict, and the run counts on every piece in the kit (A2, A3).",
  "feed.shared-reaches-followers":
    "A shared kit reaches the following feed of a runner who follows its runner (E1).",
  "feed.private-stays-out":
    "A private kit never reaches a follower's feed (D-109).",
  "call.below-threshold":
    "A runner with fewer counted verdicts than the threshold gets no Call yet, and the verdict that reaches it changes that (C0, design 194).",
  "call.flagged-not-chosen":
    "A piece the runner flagged as too much at a feel is not the Call's pick at that feel (B1, design 194).",
  "call.cohort-five-runners":
    "The cohort shows in a Call only once five runners have judged the band (D-108, design 194).",
} as const satisfies Readonly<Record<string, string>>;

/**
 * Behaviours whose specs no host runs yet, with what binds them. Their
 * specs still run against the sabotage drivers, which proves they can
 * fail. `test/architecture/acceptance-catalog.test.ts` checks that no
 * host runs one, and that every other spec has a host. A host runs a
 * feature's folder, so a spec that waits sits in a folder of its own.
 *
 * The cohort's spec waits for two hard stops in design 194: the cohort
 * cells table (a schema change) and the nightly rollup that fills it (a
 * new cron). Until both are built the request carries no cohort, and the
 * API driver's `nightPasses` refuses (`drivers/api/world.ts`).
 */
export const notYetBound = {
  "call.cohort-five-runners":
    "the cohort cells table and their nightly rollup, design 194's hard stops",
} as const satisfies Partial<Record<keyof typeof behaviours, string>>;

/**
The ports a runner acts through, without its handle.
*/
type Ports = Omit<Runner, "handle">;

/**
A port's method, as `closet.pieces`.
*/
type PortMethod = {
  [Port in keyof Ports]: `${Port}.${keyof Ports[Port] & string}`;
}[keyof Ports];

/**
 * What the HTTP driver (design 371, B3) does not do over `/v1` yet, and
 * what it waits for: each is the in-process driver's, composed in
 * `acceptance/drivers/http/`. `/v1` only reads, so a write stays here
 * until the API takes one. A key names a port method, or the compiler
 * refuses it.
 */
export const notYetOnHttp = {
  "closet.addPiece": "a write: /v1 only reads",
  "closet.retirePiece": "a write: /v1 only reads",
  "closet.pieces":
    "a piece's runs and miles: /v1's run reads (design 346, PR 5)",
  "runs.logRun": "a write: /v1 only reads",
  "runs.wear": "a write: /v1 only reads",
  "runs.giveVerdict": "a write: /v1 only reads",
  "runs.history": "/v1's run reads (design 346, PR 5)",
  "feed.follow": "a write: /v1 only reads",
  "feed.following": "a /v1 read of the following feed",
  "call.forHour": "a /v1 read of the Call",
} as const satisfies Partial<Record<PortMethod, string>>;
