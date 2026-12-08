import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  BandHistory,
  withThisRun,
} from "../../src/modules/feed/entries/components/BandHistory";
import { drawnText, saidText } from "./spoken-text";

/**
 * A3's history line (R-97): "Five states. Your history in this band:
 * [38–46°] · 2 cold · 7 dialed · 1 warm".
 *
 * `verdictBandCounts` answers keyed by verdict, −2..+2. The line folds by
 * sign, as the verdict hues do, so these fixtures put counts on both steps
 * of each side — a line that read only −1 or only +1 would pass a fixture
 * that had nothing on the other step.
 */
// Different on every step, so a mutant that reads +2 for −2 (or any
// other swap) changes a number on screen. An earlier fixture had 1 on
// both −2 and +2, and exactly that mutant survived.
const COUNTS = { "-2": 3, "-1": 1, "0": 7, "1": 0, "2": 2 };

/**
 * The measured half by everything it draws. The brackets are their own
 * hidden spans (D-150), and the band is drawn and said apart (round 53 ·
 * 162.3), so a plain text match would find none of them.
 */
function wholeText(
  text: string | RegExp,
): (content: string, element: Element | null) => boolean {
  return (_content, element) => {
    const drawn = element === null ? "" : drawnText(element);
    return (
      element?.tagName === "SPAN" &&
      (typeof text === "string" ? drawn === text : text.test(drawn))
    );
  };
}

describe("BandHistory", () => {
  it("states the band and folds the counts by sign", () => {
    render(
      <BandHistory
        counts={COUNTS}
        bandFloor={5}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    // 5°C is 41°F; a band is five degrees Celsius wide.
    expect(
      screen.getByText(wholeText("[41–50°] · 4 cold · 7 dialed · 2 warm")),
    ).toBeVisible();
    // The whole sentence, spaces included — a regex on the prose half let
    // the space before the measured half go missing unnoticed.
    const line = screen.getByText(/^Five states\./).closest("p");
    expect(drawnText(line)).toBe(
      "Five states. Your history in this band: [41–50°] · 4 cold · 7 dialed · 2 warm",
    );
    // Round 53 · 162.3: the band is said as a range, its brackets not at
    // all. "Five states." is drawn only (#1128, the owner's call,
    // 2026-12-03): heard after the five radios it added nothing.
    // Each dot is drawn and said as a comma (#1634, A10's pattern).
    expect(saidText(line)).toBe(
      "Your history in this band: 41 to 50 degrees, 4 cold, 7 dialed, 2 warm",
    );
  });

  it("draws the band's brackets without saying them", () => {
    // D-150: a reader hears "41–50° · 4 cold …", not "left bracket".
    render(
      <BandHistory
        counts={COUNTS}
        bandFloor={5}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    const glyphs = screen.getAllByText(/^[[\]]$/u);
    expect(glyphs.map((glyph) => glyph.textContent)).toEqual(["[", "]"]);
    for (const glyph of glyphs) {
      expect(glyph).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("writes the band in the runner's own units", () => {
    render(
      <BandHistory
        counts={COUNTS}
        bandFloor={5}
        units={{ temp: "c", distance: "km" }}
      />,
    );

    expect(screen.getByText(wholeText(/^\[5–10°\]/u))).toBeVisible();
  });

  it("sets the measured half in mixed-case mono, because it sits in prose", () => {
    // tokens.js: `xs` and `sm` are uppercase; `md` is mixed case for
    // values inside prose. Uppercase here would shout "7 DIALED" in the
    // middle of a sentence.
    render(
      <BandHistory
        counts={COUNTS}
        bandFloor={5}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    const measured = screen.getByText(
      wholeText("[41–50°] · 4 cold · 7 dialed · 2 warm"),
    );
    expect(measured).toHaveClass("font-mono", "text-mono-md");
    expect(measured).not.toHaveClass("uppercase");
  });

  it("says there is no history, in the words DS2 already uses for it", () => {
    // Design gave DS2's rail "No runs in this band yet." for the same fact;
    // A3's board draws no zero state of its own.
    const { container } = render(
      <BandHistory
        counts={{ "-2": 0, "-1": 0, "0": 0, "1": 0, "2": 0 }}
        bandFloor={5}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    const line = container.querySelector("p");
    expect(drawnText(line)).toBe("Five states. No runs in this band yet.");
    // Said, it names the band (#1128, the owner's words, 2026-12-03):
    // "this band" named none.
    expect(saidText(line)).toBe("No runs in 41 to 50 degrees yet.");
    expect(container.querySelector(".font-mono")).toBeNull();
  });

  it("treats history as history whatever the three counts balance to", () => {
    // "No history" is all three at zero, not any sum that happens to come
    // to zero. These two fixtures are chosen so the wrong operator would
    // land exactly on zero: cold + dialed equal to warm, and cold + warm
    // equal to dialed.
    for (const counts of [
      { "-1": 1, "0": 0, "1": 1 },
      { "-1": 1, "0": 2, "1": 1 },
    ]) {
      const { container, unmount } = render(
        <BandHistory
          counts={counts}
          bandFloor={5}
          units={{ temp: "f", distance: "mi" }}
        />,
      );
      expect(container).toHaveTextContent(/Your history in this band/);
      unmount();
    }
  });

  it("counts a verdict missing from the answer as none of it", () => {
    // A sparse answer must read as zeros, not as NaN on the screen.
    render(
      <BandHistory
        counts={{ "0": 3 }}
        bandFloor={5}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    expect(
      screen.getByText(wholeText("[41–50°] · 0 cold · 3 dialed · 0 warm")),
    ).toBeVisible();
  });
});

describe("withThisRun (#1634 A4)", () => {
  const conditions = {
    tempC: 8,
    feelsLikeC: 7,
    precipMm: 0,
    condition: "clear",
    windKph: 5,
    source: "visualcrossing" as const,
    timeZone: "America/Chicago",
    span: { minTempC: 3, maxTempC: 13, minFeelsLikeC: 2, maxFeelsLikeC: 12 },
  };

  it("adds this run's verdict to the band it is judged into", () => {
    expect(
      withThisRun({ "0": 2 }, 5, { conditions, verdict: 0 }),
    ).toStrictEqual({ "0": 3 });
    expect(withThisRun({}, 10, { conditions, verdict: 2 })).toStrictEqual({
      "2": 1,
    });
    expect(withThisRun({}, 0, { conditions, verdict: -1 })).toStrictEqual({
      "-1": 1,
    });
  });

  it("leaves another band's counts as read", () => {
    const counts = { "0": 2 };
    expect(withThisRun(counts, 5, { conditions, verdict: -2 })).toBe(counts);
  });

  it("leaves the counts as read with no verdict or no conditions", () => {
    const counts = { "0": 2 };
    expect(withThisRun(counts, 5, { conditions, verdict: undefined })).toBe(
      counts,
    );
    expect(withThisRun(counts, 5, { conditions: undefined, verdict: 0 })).toBe(
      counts,
    );
  });
});
