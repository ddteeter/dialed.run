import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BandRunsCard } from "../../src/modules/feed/entries/components/BandRunsCard";

/**
 * The band history card's heading (round 25), drawn as a range and said
 * in words (round 53 #162.3).
 */
describe("BandRunsCard", () => {
  it("says a band below freezing as the lead's words go on", () => {
    // A said line starts with a capital; inside "In …" it must not, or
    // "In Minus 10" is read as a name.
    render(
      <BandRunsCard
        lead={() => "In"}
        bandFloor={-10}
        runs={[]}
        units={{ temp: "c", distance: "km" }}
      />,
    );

    const heading = screen.getByRole("heading", {
      name: "In minus 10 to minus 5 degrees",
    });
    // The range alone, drawn then said: the heading names no rain word
    // (#2301).
    expect(heading).toHaveTextContent(
      "In −10–−5°In minus 10 to minus 5 degrees",
    );
  });

  it("lists a run's pieces as a ruled TYPE.small list, whole words and never cut (Round 62 · 353.2)", () => {
    // A long name wrapped mid-word into a two-line pill (#1140 RUNS-09).
    const long = "Capilene Cool Lightweight Long-Sleeve Shirt";
    render(
      <BandRunsCard
        lead={() => "Before, in"}
        bandFloor={0}
        runs={[
          {
            id: "01OLD1",
            runId: "01RUN1",
            day: "Aug 14",
            verdict: 0,
            conditions: {
              tempC: 6,
              feelsLikeC: 3,
              precipMm: 1,
              condition: "light rain",
              windKph: 10,
              source: "visualcrossing",
              timeZone: "America/Chicago",
              span: {
                minTempC: 6,
                maxTempC: 6,
                minFeelsLikeC: 3,
                maxFeelsLikeC: 3,
              },
            },
            pieces: [
              { itemId: "01P0", name: long },
              { itemId: "01P1", name: "Bandit split" },
            ],
          },
        ]}
        units={{ temp: "f", distance: "mi" }}
      />,
    );

    const row = document.querySelector("[data-part='band-run']");
    if (!(row instanceof HTMLElement)) throw new TypeError("no row");
    const pieces = within(row).getByRole("list");
    expect(pieces).toHaveAttribute("data-part", "band-run-pieces");
    expect(pieces).toHaveClass("flex-col");
    expect(pieces).not.toHaveClass("flex-wrap");
    const items = within(pieces).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toStrictEqual([
      long,
      "Bandit split",
    ]);
    for (const item of items) {
      // TYPE.small in the sans, a hairline between, and no pill.
      expect(item).toHaveClass(
        "border-t",
        "border-hairline",
        "first:border-t-0",
        "text-small",
      );
      expect(item).not.toHaveClass("rounded-pill", "truncate");
      expect(item.querySelector(".font-mono")).toBeNull();
    }
  });
});
