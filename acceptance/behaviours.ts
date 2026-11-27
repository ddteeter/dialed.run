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
