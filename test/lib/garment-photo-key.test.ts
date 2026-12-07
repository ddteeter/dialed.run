import { describe, expect, it } from "vitest";

import {
  GARMENT_PHOTO_ROOT,
  garmentPhotoPrefix,
  garmentSizeKey,
  garmentSizeSuffix,
  photoKeyFor,
  photoSizes,
} from "../../src/lib/garment-photo-key";

describe("the garment photo key convention", () => {
  it("builds every prefix on one root, items/ (design 186's backup copies it)", () => {
    expect(GARMENT_PHOTO_ROOT).toBe("items/");
    expect(garmentPhotoPrefix("u1")).toBe("items/u1/");
    expect(photoKeyFor("u1", "i1")).toBe("items/u1/i1");
  });

  it("names each size as a webp under the version, smallest first", () => {
    expect(photoSizes).toStrictEqual(["thumb", "card", "full"]);
    expect(garmentSizeSuffix("card")).toBe("/card.webp");
    expect(garmentSizeKey("items/u1/i1/01V", "thumb")).toBe(
      "items/u1/i1/01V/thumb.webp",
    );
    expect(garmentSizeKey("items/u1/i1/01V", "full")).toBe(
      "items/u1/i1/01V/full.webp",
    );
  });
});
