/**
 * The table behind `words.ts`: every user-facing string of B2's evidence,
 * once, with where its wording comes from. Data only, split from `fill`
 * the way `closet/tap-list-data.ts` is split from its readers: every row
 * has the shape of every other, so a run of rows reads as a clone.
 */
/**
 * Where a string's wording comes from: a Claude Design board, the said
 * form of a drawn line, a lane's guess, or words the owner chose (by
 * dialog, dated at the row).
 */
export type WordOrigin = "board" | "said" | "guess" | "owner";

export const words = {
  // ---- counts -------------------------------------------------------------
  // C0a draws "twice"; Round 69's 364.4 confirms once, twice, then digits.
  once: { origin: "board", text: "once" },
  twice: { origin: "board", text: "twice" },
  times: { origin: "board", text: "{count} times" },
  // C0a draws "11 RUNS IN BAND"; 364.4 confirms "1 RUN".
  runOne: { origin: "board", text: "1 run" },
  runMany: { origin: "board", text: "{count} runs" },

  // ---- one line per piece ---------------------------------------------------
  // B2: "DIALED 8 OF 9 · 38–46°".
  pieceDialed: {
    origin: "board",
    text: "DIALED [{dialed} OF {of}] · [{band}]",
  },
  pieceDialedSaid: { origin: "said", text: "Dialed {dialed} of {of}, {band}" },
  flagTooMuch: { origin: "guess", text: "TOO MUCH [{times}] · [{band}]" },
  flagTooMuchSaid: { origin: "said", text: "Too much {times}, {band}" },
  flagNotEnough: { origin: "guess", text: "NOT ENOUGH [{times}] · [{band}]" },
  flagNotEnoughSaid: { origin: "said", text: "Not enough {times}, {band}" },
  // O5 draws "CLIMATE COHORT · 78% AT 58°"; the contract carries a band,
  // not a temperature, so the band takes the number's place.
  cohortClimate: {
    origin: "guess",
    text: "RUNNERS IN YOUR CLIMATE · [{percent}%] AT [{band}]",
  },
  cohortClimateSaid: {
    origin: "said",
    text: "Runners in your climate, {percent} percent at {band}",
  },
  cohortEveryone: {
    origin: "guess",
    text: "ALL RUNNERS · [{percent}%] AT [{band}]",
  },
  cohortEveryoneSaid: {
    origin: "said",
    text: "All runners, {percent} percent at {band}",
  },
  // Closet C's WORKS AT readout, said as `worksAtForms` says it.
  worksAt: { origin: "guess", text: "WORKS AT [{range}]" },
  worksAtSaid: { origin: "said", text: "Works at {range}" },
  // B2's evidence slot for a piece with nothing counted behind it.
  noVerdicts: { origin: "board", text: "NO VERDICTS YET" },
  noVerdictsSaid: { origin: "said", text: "No verdicts yet" },

  // ---- the hi-viz paragraph -------------------------------------------------
  // C0a: "You've been too cold twice in this band."
  coldRuns: {
    origin: "board",
    text: "You've been too cold {times} on runs like this.",
  },
  // The owner's warm mirror of C0a's cold sentence (Q10, 2026-11-26).
  warmRuns: {
    origin: "guess",
    text: "You've been too warm {times} on runs like this.",
  },
  // C0a: "Skip gloves — too much at 41° last week." The contract carries
  // a count, not a date or a temperature.
  skipPiece: {
    origin: "guess",
    text: "Skip the {name} — too much {times} on runs like this.",
  },

  // ---- the reading ----------------------------------------------------------
  // R65·378: "AIR 41°" after the feels-like reading. A caption, typed in
  // sentence case and drawn in capitals by `Mono`.
  air: { origin: "board", text: "Air" },

  // ---- the header ---------------------------------------------------------
  // C0a: "CONFIDENT · 11 RUNS IN BAND".
  confident: { origin: "board", text: "CONFIDENT · [{runs}] LIKE THIS" },
  confidentSaid: { origin: "said", text: "Confident, {runs} like this" },
  probable: { origin: "guess", text: "PROBABLE · [{runs}] LIKE THIS" },
  probableSaid: { origin: "said", text: "Probable, {runs} like this" },
  // C1b. The heading's tag (Round 63, 371), typed in sentence case and
  // drawn in capitals by `Mono`, so the heading is heard "Borrowed call".
  borrowed: { origin: "board", text: "Borrowed call" },
  // C1b: "You've logged 0 runs above 72°. This comes from Denver runners
  // at 84°, not from you." A sentence names its band as feels-like
  // (R65·378: "at feels 32–41°"), said as a measured line says "feels".
  // `{from}` is the sentence that says where the kit came from, one of
  // the two below.
  borrowedInBand: {
    origin: "guess",
    text: "You've logged {runs} at feels {band}. {from}",
  },
  borrowedInBandSaid: {
    origin: "said",
    text: "You've logged {runs} at feels like {band}. {from}",
  },
  borrowedFromRunners: {
    origin: "guess",
    text: "This comes from {source}, not from you.",
  },
  // No cohort share behind any pick (#2282, #2283): the kit came from the
  // closet's own estimated ranges, so no other runner is credited, and no
  // count of runs is given, since the Call's count (judged runs at effort,
  // in the same rain) is not the one the runner sees elsewhere. The
  // owner's two sentences (2026-12-24), the second also said alone.
  borrowedNoVerdicts: {
    origin: "owner",
    text: "No verdicts from you yet for an hour like this. {from}",
  },
  borrowedFromCloset: {
    origin: "owner",
    text: "This comes from your closet's estimated ranges, not your runs.",
  },
  // C0b: "Runners in your climate mostly go long-sleeve…".
  sourceClimate: { origin: "board", text: "runners in your climate" },
  sourceOthers: { origin: "guess", text: "other runners" },
  // O5.
  bestGuess: { origin: "board", text: "BEST GUESS" },
  // O5: "I don't know you yet. This comes from your closet, your climate,
  // and 4 runs you tagged." The contract counts no tagged runs.
  bestGuessBody: {
    origin: "guess",
    text: "I don't know you yet. This comes from your closet and your climate.",
  },
  // C0b: "UNTIL YOUR FIRST CALL · 7 · more verdicts". A caption, so typed
  // in sentence case and drawn in capitals by `Mono`, as the screen's own
  // captions are: a screen reader says the words rather than spelling them.
  untilFirstCall: { origin: "board", text: "Until your first Call" },
  moreVerdictOne: { origin: "guess", text: "more verdict" },
  moreVerdictMany: { origin: "board", text: "more verdicts" },
  // C0a and B2 draw "WEAR THIS"; C1b and O5 "PROBABLY WEAR". The verb is
  // the screen's h1, typed in sentence case and drawn in capitals, so it
  // is heard "Probably wear" (Round 63, 371).
  wearThis: { origin: "board", text: "Wear this" },
  probablyWear: { origin: "board", text: "Probably wear" },

  // ---- why not the X ------------------------------------------------------
  // B2: "Why not the vest?". Every answer is the owner's (2026-11-27 and
  // Round 69's 365.1), worded so a plural piece reads right ("the gloves").
  whyNotQuestion: { origin: "board", text: "Why not the {name}?" },
  answerFlagged: {
    origin: "owner",
    text: "You marked the {name} too much {times} on runs like this.",
  },
  // Round 69, 365.1: both in the owner's "in this band" shape (owner,
  // 2026-12-06; "the {name}" so a plural reads right, owner, 2026-12-07).
  answerLeftOut: {
    origin: "owner",
    text: "Your runs like this don't call for the {name}.",
  },
  // #2283 (owner, 2026-12-24): an answer cites only runs there are. With
  // no run of the runner's in the band, or no forecast and so no band:
  answerLeftOutNoRuns: {
    origin: "owner",
    text: "Nothing in your runs calls for the {name} yet.",
  },
  // The chosen piece has no record in the band, so its rank came from its
  // estimate; with no forecast there is no band for "here" to mean.
  answerRanked: {
    origin: "owner",
    text: "The {chosen} ranked higher on estimated range. No verdicts here yet.",
  },
  answerRankedNoForecast: {
    origin: "owner",
    text: "The {chosen} ranked higher across all your runs.",
  },
  answerDialedOnly: {
    origin: "owner",
    text: "The {chosen}: dialed {dialed} of {of} on runs like this. No verdicts here yet for the {name}.",
  },
  answerDialedBoth: {
    origin: "owner",
    text: "The {chosen}: dialed {dialed} of {of} on runs like this. The {name}: {askedDialed} of {askedOf}.",
  },
} as const satisfies Record<
  string,
  { readonly origin: WordOrigin; readonly text: string }
>;
