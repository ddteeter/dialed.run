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
} as const satisfies Readonly<Record<string, string>>;

export type BehaviourId = keyof typeof behaviours;
