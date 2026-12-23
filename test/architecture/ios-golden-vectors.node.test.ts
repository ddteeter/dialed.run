/**
 * **The iOS app's golden vectors are what the web answers now** (PLAT-14,
 * #1961; design 381). The Swift in `ios/Packages/DialedDomain` is tested
 * against these files and never against the TypeScript, so a web rule that
 * moves without them leaves the two apps disagreeing with every test green.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { GOLDEN_FOLDER, goldenFiles } from "../../scripts/ios/golden-vectors";

const FIX = "Run `npx tsx scripts/ios-golden-vectors.ts`, then fix the Swift.";

describe("the iOS golden vectors", () => {
  const files = goldenFiles();

  it("are the files the script writes, and no others", () => {
    expect(new Set(readdirSync(GOLDEN_FOLDER))).toStrictEqual(
      new Set(files.keys()),
    );
  });

  it.each(Array.from(files, ([name, text]) => ({ name, text })))(
    "$name is what the web answers",
    ({ name, text }) => {
      expect(readFileSync(path.join(GOLDEN_FOLDER, name), "utf8"), FIX).toBe(
        text,
      );
    },
  );

  it("hold the cases Swift's own rounding gets wrong", () => {
    const measures = files.get("measures.json");
    const temperature = files.get("temperature.json");
    // An exact tie at a tenth, taken up; `String(format:)` answers 1.2.
    expect(measures).toContain('{"distanceM":1250,"unit":"km","out":"1.3km"}');
    // Half a degree below zero, taken up; `rounded()` answers -3.
    expect(temperature).toContain('{"tempC":-2.5,"unit":"c","out":"−2°"}');
    // Rounds to -0, drawn without a minus.
    expect(temperature).toContain('{"tempC":-0.4,"unit":"c","out":"0°"}');
  });
});
