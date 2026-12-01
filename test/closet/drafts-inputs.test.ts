import { describe, expect, it } from "vitest";

import {
  draftGarmentInput,
  draftIdInput,
  PASTE_TEXT_MAX,
  pasteDraftsInput,
} from "../../src/modules/closet/drafts/inputs";
import { newUlid } from "../../src/lib/ids";

describe("pasteDraftsInput", () => {
  it("takes a paste up to twice the cap of the longest links", () => {
    expect(PASTE_TEXT_MAX).toBe(2 * 50 * 2048);
    const longest = "x".repeat(PASTE_TEXT_MAX);
    expect(pasteDraftsInput.parse({ text: longest })).toStrictEqual({
      text: longest,
    });
  });

  it("refuses a longer paste, saying what to do", () => {
    const refused = pasteDraftsInput.safeParse({
      text: "x".repeat(PASTE_TEXT_MAX + 1),
    });
    expect(refused.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Paste fewer links at once.",
    ]);
  });

  it("refuses a paste that is not text", () => {
    expect(pasteDraftsInput.safeParse({ text: 5 }).success).toBe(false);
    expect(pasteDraftsInput.safeParse({}).success).toBe(false);
  });
});

describe("draftGarmentInput", () => {
  it("takes a draft id that is a ULID", () => {
    const garment = { category: "top", name: "Harrier", type: "tee" };
    expect(
      draftGarmentInput.safeParse({ draftId: "draft-1", garment }).success,
    ).toBe(false);
  });

  it("take the garment through the garment contract", () => {
    const draftId = newUlid();
    const garment = { category: "top", name: "Harrier", type: "tee" };
    expect(draftGarmentInput.parse({ draftId, garment })).toStrictEqual({
      draftId,
      garment,
    });
    expect(
      draftGarmentInput.safeParse({ draftId, garment: { category: "top" } })
        .success,
    ).toBe(false);
  });
});

describe("draftIdInput", () => {
  it("takes a draft id that is a ULID, and nothing else", () => {
    const draftId = newUlid();
    expect(draftIdInput.parse({ draftId })).toStrictEqual({ draftId });
    expect(draftIdInput.safeParse({ draftId: "draft-1" }).success).toBe(false);
    expect(draftIdInput.safeParse({}).success).toBe(false);
  });
});
