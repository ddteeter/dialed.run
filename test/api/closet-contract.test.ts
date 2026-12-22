/**
 * The app's closet contract held to what it mirrors (design 374 §B3):
 * its query to the web closet's filters, each as a query string writes
 * it, and its photo to the sizes the web serves. A second copy of either
 * list would drift without a word.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  closetQueryShape,
  closetSchemas,
  photoSizeSchema,
} from "../../src/lib/contracts/api-v1/closet";
import { photoSizes } from "../../src/lib/garment-photo-key";
import { closetFiltersInput } from "../../src/modules/closet/inputs";

function sorted(names: readonly string[]): string[] {
  return names.toSorted((a, b) => a.localeCompare(b));
}

describe("the app's closet contract", () => {
  it("takes the web closet's filters, every one of them, by the same names", () => {
    const web = sorted(Object.keys(closetFiltersInput.shape));
    const app = sorted(Object.keys(closetQueryShape()));
    expect(app).toStrictEqual(web);
  });

  it("reads each filter as a query writes it into what the web's filters take", () => {
    const query = {
      category: "top",
      minTempC: "-4.5",
      maxTempC: "12",
      windResistant: "true",
      waterResistant: "false",
      performance: "most_dialed",
      includeRetired: "true",
    };
    const parsed = z.strictObject(closetQueryShape()).parse(query);
    expect(closetFiltersInput.parse(parsed)).toStrictEqual({
      category: "top",
      minTempC: -4.5,
      maxTempC: 12,
      windResistant: true,
      waterResistant: false,
      performance: "most_dialed",
      includeRetired: true,
    });
  });

  it("refuses a temperature or a flag a query cannot mean", () => {
    const { minTempC, windResistant } = closetQueryShape();
    // " 12.5" and "+12.5" are numbers to `Number`, so only the pattern's
    // start keeps them out.
    const sent = ["", "warm", "1e3", "12.", "--1", "12.345", "150.01"];
    for (const bad of [...sent, " 12.5", "+12.5"]) {
      expect(minTempC.safeParse(bad).success, bad).toBe(false);
    }
    for (const [good, read] of [
      ["-150.00", -150],
      ["0.07", 0.07],
      ["12.83", 12.83],
    ] as const) {
      expect(minTempC.parse(good), good).toBe(read);
    }
    for (const bad of ["", "yes", "1", "TRUE"]) {
      expect(windResistant.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("serves a photo at each size the web serves, and no other", () => {
    expect(photoSizeSchema().options).toStrictEqual([...photoSizes]);
    const photo = closetSchemas().list.shape.data.element.shape.photo.unwrap();
    expect(sorted(Object.keys(photo.shape))).toStrictEqual(
      sorted([...photoSizes, "checking"]),
    );
  });
});
