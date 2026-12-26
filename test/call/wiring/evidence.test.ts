/**
 * The scorer and the evidence lines, wired: the real `score` answers, and
 * `b2View` turns the answer into what a runner would read on B2. One
 * persona per confidence the scorer gives.
 */
import { describe, expect, it } from "vitest";

import type {
  CallRequest,
  CallResult,
} from "../../../src/modules/call/contract";
import {
  b2View,
  whyNot,
  type B2View,
} from "../../../src/modules/call/evidence";
import { score } from "../../../src/modules/call/scorer";
import {
  aCell,
  aForecast,
  aPiece,
  aRequest,
  aRun,
  runs,
  verdictCounts,
  wore,
} from "../scorer/builders";

const CLOSET = [
  aPiece("zip", "tops", { lowC: 3, highC: 12 }),
  aPiece("tee", "tops", { lowC: 13 }),
  aPiece("tights", "bottoms", { lowC: -7, highC: 4 }),
  aPiece("shorts", "bottoms", { lowC: 4 }),
  aPiece("vest", "outer", { lowC: -4, highC: 6 }),
  aPiece("pegasus", "shoes"),
];

const NAMES: ReadonlyMap<string, string> = new Map([
  ["zip", "half-zip"],
  ["tee", "grey tee"],
  ["tights", "tights"],
  ["shorts", "split shorts"],
  ["vest", "vest"],
  ["pegasus", "Pegasus"],
]);

const SUMMER_KIT = [
  wore("tee", "tops"),
  wore("shorts", "bottoms"),
  wore("pegasus", "shoes"),
];

/**
Dialed summer runs, in a band no Call below asks about.
*/
function summerRuns(count: number) {
  return runs(count, { judgedFeelsLikeC: 22, worn: SUMMER_KIT });
}

const WINTER_KIT = [
  wore("zip", "tops"),
  wore("tights", "bottoms"),
  wore("pegasus", "shoes"),
];

/**
The kit of the confident runner's too-warm runs, the vest flagged or not.
*/
function warmKit(flag?: "too_much") {
  return [
    wore("zip", "tops"),
    wore("shorts", "bottoms"),
    wore("vest", "outer", flag),
    wore("pegasus", "shoes"),
  ];
}

function answered(request: CallRequest, unit: "f" | "c") {
  const result: CallResult = score(request);
  const view: B2View = b2View(result, { unit, names: NAMES });
  return { result, view };
}

function line(pieceId: string, name: string, shown: string, said: string) {
  return { pieceId, name, line: { shown, said } };
}

describe("B2 for a runner the Call is confident about", () => {
  // Seven runs in the 5 °C dry band: five dialed in the summer kit, two too
  // warm in the half-zip and the vest, the vest flagged on one of them.
  const request = aRequest({
    history: [
      ...summerRuns(10),
      ...runs(5, { worn: SUMMER_KIT }),
      aRun({ verdict: 1, worn: warmKit("too_much") }),
      aRun({ verdict: 2, worn: warmKit() }),
    ],
    closet: CLOSET,
  });

  it("is what the scorer answered: confident, with the warm runs' kit", () => {
    const { result } = answered(request, "f");

    expect(result.confidence).toBe("confident");
    expect(result.verdictsSoFar).toBe(17);
    expect(result.personalRunsInBand).toBe(7);
    expect(result.kit.map((piece) => piece.pieceId)).toStrictEqual([
      "tee",
      "shorts",
      "pegasus",
    ]);
    expect(result.warmRuns?.worn.map((piece) => piece.pieceId)).toStrictEqual([
      "pegasus",
      "shorts",
      "vest",
      "zip",
    ]);
  });

  it("reads as a kit to wear, each piece with its own record", () => {
    expect(answered(request, "f").view).toStrictEqual({
      header: {
        kind: "call",
        title: {
          shown: "CONFIDENT · [7 RUNS] LIKE THIS",
          said: "Confident, 7 runs like this",
        },
        verb: "Wear this",
      },
      pieces: [
        line(
          "tee",
          "grey tee",
          "DIALED [5 OF 5] · [41–50°]",
          "Dialed 5 of 5, 41 to 50 degrees",
        ),
        line(
          "shorts",
          "split shorts",
          "DIALED [5 OF 7] · [41–50°]",
          "Dialed 5 of 7, 41 to 50 degrees",
        ),
        line(
          "pegasus",
          "Pegasus",
          "DIALED [5 OF 7] · [41–50°]",
          "Dialed 5 of 7, 41 to 50 degrees",
        ),
      ],
      paragraph:
        "You've been too warm twice on runs like this. Skip the vest — too much once on runs like this.",
      whyNot: ["tights", "zip", "vest"],
    });
  });

  it("shows the band at effort on every line, with the weather's band carried beside it (owner, 2026-11-27)", () => {
    const workout = answered(
      { ...request, conditions: aForecast(2), effort: "workout" },
      "f",
    );

    expect(workout.result.bandFloorC).toBe(5);
    expect(workout.result.weatherBandFloorC).toBe(0);
    expect(workout.view).toStrictEqual(answered(request, "f").view);
  });

  it("says the warm line because the kit dropped the vest worn on those runs", () => {
    const { result } = answered(request, "f");
    const stillInTheVest: CallResult = {
      ...result,
      warmRuns: { bandFloorC: 5, worn: [] },
    };

    expect(b2View(stillInTheVest, { unit: "f", names: NAMES }).paragraph).toBe(
      "Skip the vest — too much once on runs like this.",
    );
  });

  it("answers why not for each piece it offers one for", () => {
    const { result, view } = answered(request, "f");

    expect(view.whyNot.map((id) => whyNot(result, id, NAMES))).toStrictEqual([
      {
        question: "Why not the tights?",
        answer:
          "The split shorts: dialed 5 of 7 on runs like this. No verdicts here yet for the tights.",
      },
      {
        question: "Why not the half-zip?",
        answer:
          "The grey tee: dialed 5 of 5 on runs like this. The half-zip: 0 of 2.",
      },
      {
        question: "Why not the vest?",
        answer: "You marked the vest too much once on runs like this.",
      },
    ]);
  });
});

describe("B2 for a runner with a few runs in the band", () => {
  // Three runs in the -5 °C band: two too cold, one dialed, all in one kit.
  const request = aRequest({
    conditions: aForecast(-3),
    history: [
      ...summerRuns(12),
      ...runs(2, { judgedFeelsLikeC: -2, verdict: -1, worn: WINTER_KIT }),
      aRun({ judgedFeelsLikeC: -4, verdict: 0, worn: WINTER_KIT }),
    ],
    closet: CLOSET,
  });

  it("reads as probable, in the reader's unit, and says how often they were cold", () => {
    const { result, view } = answered(request, "c");

    expect(result.confidence).toBe("probable");
    expect(view).toStrictEqual({
      header: {
        kind: "call",
        title: {
          shown: "PROBABLE · [3 RUNS] LIKE THIS",
          said: "Probable, 3 runs like this",
        },
        verb: "Probably wear",
      },
      pieces: [
        line(
          "zip",
          "half-zip",
          "DIALED [1 OF 3] · [−5–0°]",
          "Dialed 1 of 3, minus 5 to 0 degrees",
        ),
        line(
          "tights",
          "tights",
          "DIALED [1 OF 3] · [−5–0°]",
          "Dialed 1 of 3, minus 5 to 0 degrees",
        ),
        line(
          "pegasus",
          "Pegasus",
          "DIALED [1 OF 3] · [−5–0°]",
          "Dialed 1 of 3, minus 5 to 0 degrees",
        ),
      ],
      paragraph: "You've been too cold twice on runs like this.",
      whyNot: ["vest", "shorts", "tee"],
    });
  });
});

describe("B2 for a runner with no run in the band", () => {
  // Fifteen summer runs, and a Call for a 27 °C hour: the 25 °C band, where
  // only the cohort has anything, the tops from the runner's own climate.
  const request = aRequest({
    conditions: aForecast(27),
    runner: { climateZone: "Cfb" },
    history: summerRuns(15),
    closet: CLOSET,
    cohort: [
      aCell({
        rung: "zone",
        climateZone: "Cfb",
        bandFloorC: 25,
        group: "tops",
        bandRunners: 10,
        groupRunners: 9,
        verdicts: verdictCounts({ 0: 12, 1: 3 }),
      }),
      aCell({
        bandFloorC: 25,
        group: "bottoms",
        bandRunners: 40,
        groupRunners: 31,
        verdicts: verdictCounts({ 0: 30 }),
      }),
    ],
  });

  it("reads as borrowed, and says whose runs it leans on", () => {
    const { result, view } = answered(request, "f");

    expect(result.confidence).toBe("borrowed");
    expect(view.header).toStrictEqual({
      kind: "call",
      title: { shown: "Borrowed call", said: "Borrowed call" },
      body: {
        shown:
          "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
        said: "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
      },
      verb: "Probably wear",
    });
    expect(view.paragraph).toBeUndefined();
    expect(view.whyNot).toStrictEqual(["tights", "zip", "vest"]);
  });

  it("reads each piece's line from the cohort that picked it (owner, 2026-11-27)", () => {
    const { result, view } = answered(request, "f");

    expect(result.evidence).toStrictEqual([
      {
        kind: "personal-band",
        bandFloorC: 25,
        weatherBandFloorC: 25,
        cold: 0,
        dialed: 0,
        warm: 0,
      },
    ]);
    expect(view.pieces).toStrictEqual([
      line(
        "tee",
        "grey tee",
        "RUNNERS IN YOUR CLIMATE · [90%] AT [77–86°]",
        "Runners in your climate, 90 percent at 77 to 86 degrees",
      ),
      line(
        "shorts",
        "split shorts",
        "ALL RUNNERS · [78%] AT [77–86°]",
        "All runners, 78 percent at 77 to 86 degrees",
      ),
      line("pegasus", "Pegasus", "NO VERDICTS YET", "No verdicts yet"),
    ]);
  });

  it("falls through to the estimate for a group the cohort has no cell for", () => {
    const topsOnly = { ...request, cohort: request.cohort.slice(0, 1) };

    expect(answered(topsOnly, "f").view.pieces).toStrictEqual([
      line(
        "tee",
        "grey tee",
        "RUNNERS IN YOUR CLIMATE · [90%] AT [77–86°]",
        "Runners in your climate, 90 percent at 77 to 86 degrees",
      ),
      line(
        "shorts",
        "split shorts",
        "WORKS AT [39°+]",
        "Works at 39 degrees and up",
      ),
      line("pegasus", "Pegasus", "NO VERDICTS YET", "No verdicts yet"),
    ]);
  });
});

describe("B2 for a runner below the verdict threshold", () => {
  // Eight runs in the Call's own band: two too cold, and the vest flagged
  // on one. Past the threshold the same runs fill a kit and a paragraph.
  const inBand = [
    ...runs(5, { worn: SUMMER_KIT }),
    ...runs(2, { verdict: -1, worn: SUMMER_KIT }),
    aRun({ worn: warmKit("too_much") }),
  ];
  const request = aRequest({ history: inBand, closet: CLOSET });

  it("is ranked and offered no kit (owner, 2026-11-27)", () => {
    const { result } = answered(request, "f");

    expect(result.confidence).toBe("below-threshold");
    expect(result.verdictsSoFar).toBe(8);
    expect(result.kit).toStrictEqual([]);
    expect(result.ranking.map((piece) => piece.pieceId)).toStrictEqual([
      "zip",
      "shorts",
      "pegasus",
      "tee",
      "vest",
      "tights",
    ]);
  });

  it("reads as the count to the first Call, and nothing else", () => {
    const { result, view } = answered(request, "f");

    expect(view).toStrictEqual({
      header: {
        kind: "count",
        title: "Until your first Call",
        remaining: 7,
        noun: "more verdicts",
      },
      pieces: [],
      paragraph: undefined,
      whyNot: [],
    });
    expect(whyNot(result, "vest", NAMES)).toBeUndefined();
  });

  it("reads as a kit, a paragraph and why-nots once the same runner passes the threshold", () => {
    const known = { ...request, history: [...summerRuns(7), ...inBand] };
    const { result, view } = answered(known, "f");

    expect(result.confidence).toBe("confident");
    expect(view.pieces.map((piece) => piece.pieceId)).toStrictEqual([
      "zip",
      "shorts",
      "pegasus",
    ]);
    expect(view.paragraph).toBe(
      "You've been too cold twice on runs like this. Skip the vest — too much once on runs like this.",
    );
    expect(view.whyNot).toStrictEqual(["tee", "vest", "tights"]);
  });
});
