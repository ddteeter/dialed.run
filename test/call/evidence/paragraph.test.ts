import { describe, expect, it } from "vitest";

import type {
  ResultFact,
  ScoredPiece,
  WarmRunsWorn,
} from "../../../src/modules/call/contract";
import { kitParagraph } from "../../../src/modules/call/evidence/paragraph";
import { names, piece, result } from "./fixtures";

const band = {
  kind: "personal-band",
  bandFloorC: 5,
  cold: 2,
  dialed: 8,
  warm: 1,
} as const;

function tooMuch(pieceId: string, times: number, bandFloorC = 5) {
  return {
    kind: "personal-flag",
    pieceId,
    bandFloorC,
    flag: "too_much",
    times,
  } as const;
}

const runner = names({ zip: "half-zip", gloves: "gloves", mitts: "mitts" });

describe("kitParagraph", () => {
  it("says both sentences, cold first", () => {
    const zip = piece("zip", "tops");
    const call = result({
      evidence: [band],
      kit: [zip],
      ranking: [zip, piece("gloves", "hands_head", [tooMuch("gloves", 1)])],
    });
    expect(kitParagraph(call, runner)).toBe(
      "You've been too cold twice on runs like this. Skip the gloves — too much once on runs like this.",
    );
  });

  it("says nothing below the threshold, where there is no kit to speak of (owner, 2026-11-27)", () => {
    const call = result({
      confidence: "below-threshold",
      evidence: [band],
      ranking: [piece("gloves", "hands_head", [tooMuch("gloves", 1)])],
    });
    expect(kitParagraph(call, runner)).toBeUndefined();
    expect(kitParagraph({ ...call, confidence: "probable" }, runner)).toBe(
      "You've been too cold twice on runs like this. Skip the gloves — too much once on runs like this.",
    );
  });

  it("says the cold sentence alone", () => {
    const zip = piece("zip", "tops");
    const thrice = result({
      evidence: [{ ...band, cold: 3 }],
      kit: [zip],
      ranking: [zip],
    });
    expect(kitParagraph(thrice, runner)).toBe(
      "You've been too cold 3 times on runs like this.",
    );
    const once = result({ evidence: [{ ...band, cold: 1 }] });
    expect(kitParagraph(once, runner)).toBe(
      "You've been too cold once on runs like this.",
    );
  });

  it("says nothing of the band when no run was cold or warm", () => {
    const even = result({ evidence: [{ ...band, cold: 0, warm: 0 }] });
    expect(kitParagraph(even, runner)).toBeUndefined();
  });

  it("says cold on a tie, as the board does", () => {
    const even = result({ evidence: [{ ...band, cold: 2, warm: 2 }] });
    expect(kitParagraph(even, runner)).toBe(
      "You've been too cold twice on runs like this.",
    );
  });

  it("reads only the band of this hour", () => {
    const other = { ...band, bandFloorC: 10, cold: 3 };
    expect(kitParagraph(result({ evidence: [other, band] }), runner)).toBe(
      "You've been too cold twice on runs like this.",
    );
    expect(kitParagraph(result({ evidence: [other] }), runner)).toBeUndefined();
    const flagged = piece("gloves", "hands_head", [tooMuch("gloves", 2, 10)]);
    expect(
      kitParagraph(result({ ranking: [flagged] }), runner),
    ).toBeUndefined();
  });

  it("reads no band's facts when there is no forecast", () => {
    expect(
      kitParagraph(result({ bandFloorC: undefined, evidence: [band] }), runner),
    ).toBeUndefined();
  });

  it("skips the loudest too-much the kit left out", () => {
    const call = result({
      ranking: [
        piece("mitts", "hands_head", [tooMuch("mitts", 2)]),
        piece("gloves", "hands_head", [tooMuch("gloves", 3)]),
        piece("zip", "tops", [tooMuch("zip", 2)]),
      ],
    });
    expect(kitParagraph(call, runner)).toBe(
      "Skip the gloves — too much 3 times on runs like this.",
    );
  });

  it("keeps the first of a tie", () => {
    const call = result({
      ranking: [
        piece("mitts", "hands_head", [tooMuch("mitts", 2)]),
        piece("gloves", "hands_head", [tooMuch("gloves", 2)]),
      ],
    });
    expect(kitParagraph(call, runner)).toBe(
      "Skip the mitts — too much twice on runs like this.",
    );
  });

  it("never skips a piece the kit chose, nor one it was not enough", () => {
    const zip = piece("zip", "tops", [tooMuch("zip", 4)]);
    const gloves = piece("gloves", "hands_head", [
      { ...tooMuch("gloves", 5), flag: "not_enough" },
      tooMuch("gloves", 1),
    ]);
    expect(
      kitParagraph(result({ kit: [zip], ranking: [zip, gloves] }), runner),
    ).toBe("Skip the gloves — too much once on runs like this.");
  });

  it("says no skip for a piece with no name", () => {
    const call = result({
      ranking: [piece("anon", "hands_head", [tooMuch("anon", 2)])],
    });
    expect(kitParagraph(call, runner)).toBeUndefined();
  });

  it("says nothing with no facts", () => {
    expect(kitParagraph(result(), runner)).toBeUndefined();
  });
});

const own = (pieceId: string, lowC: number) =>
  ({ kind: "estimate", pieceId, range: { lowC } }) as const;
const worn = (...pieces: WarmRunsWorn["worn"]): WarmRunsWorn => ({
  bandFloorC: 5,
  worn: pieces,
});

const warmBand = { ...band, cold: 0, warm: 2 };

/**
The paragraph for this kit, after these too-warm runs in a band with this record.
*/
function paragraphAfter(
  kit: readonly ScoredPiece[],
  warmRuns: WarmRunsWorn,
  record: ResultFact = warmBand,
): string | undefined {
  return kitParagraph(result({ kit, warmRuns, evidence: [record] }), runner);
}

describe("the warm line", () => {
  const longSleeve = {
    pieceId: "ls",
    group: "tops",
    estimate: { lowC: 5 },
  } as const;
  const vest = { pieceId: "vest", group: "outer" } as const;
  const warmLine = "You've been too warm twice on runs like this.";

  it("shows when the kit drops a group worn on the warm runs", () => {
    const kit = [piece("ls", "tops", [own("ls", 5)])];
    expect(paragraphAfter(kit, worn(longSleeve, vest))).toBe(warmLine);
  });

  it("shows when a piece is swapped for a lighter one", () => {
    const kit = [piece("tee", "tops", [own("tee", 15)])];
    expect(paragraphAfter(kit, worn(longSleeve))).toBe(warmLine);
  });

  it("says nothing of warmth in the same kit", () => {
    const kit = [piece("ls", "tops", [own("ls", 5)])];
    expect(paragraphAfter(kit, worn(longSleeve))).toBeUndefined();
  });

  it("says nothing of warmth for the same piece, whatever its estimate now", () => {
    const kit = [piece("ls", "tops", [own("ls", 9)])];
    expect(paragraphAfter(kit, worn(longSleeve))).toBeUndefined();
  });

  it("says nothing of warmth in a heavier kit", () => {
    const kit = [piece("ls", "tops", [own("ls", 5)])];
    const tee = {
      pieceId: "tee",
      group: "tops",
      estimate: { lowC: 15 },
    } as const;
    expect(paragraphAfter(kit, worn(tee))).toBeUndefined();
    const even = [piece("tee", "tops", [own("tee", 5)])];
    expect(paragraphAfter(even, worn(longSleeve))).toBeUndefined();
  });

  it("says nothing of warmth without the fact, or with another band's", () => {
    const kit = [piece("tee", "tops", [own("tee", 15)])];
    expect(
      kitParagraph(result({ kit, evidence: [warmBand] }), runner),
    ).toBeUndefined();
    expect(
      paragraphAfter(kit, { bandFloorC: 10, worn: [longSleeve] }),
    ).toBeUndefined();
  });

  it("does not call a swap lighter when either range has no low end", () => {
    const bare = [piece("tee", "tops")];
    expect(paragraphAfter(bare, worn(longSleeve))).toBeUndefined();
    const kit = [piece("tee", "tops", [own("tee", 15)])];
    expect(
      paragraphAfter(kit, worn({ pieceId: "ls", group: "tops" })),
    ).toBeUndefined();
    const highOnly = [
      piece("tee", "tops", [
        { kind: "estimate", pieceId: "tee", range: { highC: 30 } },
      ]),
    ];
    expect(paragraphAfter(highOnly, worn(longSleeve))).toBeUndefined();
  });

  it("finds the estimate behind the piece's other facts", () => {
    const record = {
      kind: "personal-piece",
      pieceId: "tee",
      bandFloorC: 5,
      dialed: 1,
      of: 3,
    } as const;
    const kit = [piece("tee", "tops", [record, own("tee", 15)])];
    expect(paragraphAfter(kit, worn(longSleeve))).toBe(warmLine);
  });

  it("reads the kit piece's own estimate, not another's", () => {
    const kit = [piece("tee", "tops", [own("other", 15)])];
    expect(paragraphAfter(kit, worn(longSleeve))).toBeUndefined();
    const both = [piece("tee", "tops", [own("other", 1), own("tee", 15)])];
    expect(paragraphAfter(both, worn(longSleeve))).toBe(warmLine);
  });

  it("wins over cold when warm runs outnumber cold ones", () => {
    const kit = [piece("tee", "tops", [own("tee", 15)])];
    const record = { ...band, cold: 1, warm: 3 };
    expect(paragraphAfter(kit, worn(longSleeve), record)).toBe(
      "You've been too warm 3 times on runs like this.",
    );
  });

  it("leaves the cold line when warm cannot show", () => {
    const kit = [piece("ls", "tops", [own("ls", 5)])];
    const record = { ...band, cold: 1, warm: 3 };
    expect(paragraphAfter(kit, worn(longSleeve), record)).toBe(
      "You've been too cold once on runs like this.",
    );
  });

  it("leaves cold on a tie, even in a lighter kit", () => {
    const kit = [piece("tee", "tops", [own("tee", 15)])];
    const record = { ...band, cold: 2, warm: 2 };
    expect(paragraphAfter(kit, worn(longSleeve), record)).toBe(
      "You've been too cold twice on runs like this.",
    );
  });

  it("sits beside a skip", () => {
    const tee = piece("tee", "tops", [own("tee", 15)]);
    const call = result({
      evidence: [warmBand],
      kit: [tee],
      ranking: [tee, piece("gloves", "hands_head", [tooMuch("gloves", 1)])],
    });
    expect(kitParagraph({ ...call, warmRuns: worn(longSleeve) }, runner)).toBe(
      "You've been too warm twice on runs like this. Skip the gloves — too much once on runs like this.",
    );
  });
});
