import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Units } from "../../../src/lib/contracts";
import type { CallResult } from "../../../src/modules/call/contract";
import { callReading } from "../../../src/modules/call/evidence";
import { CallScreen } from "../../../src/modules/call/screen/components/CallScreen";
import { drawnText, saidText } from "../../modules/spoken-text";
import { violations } from "../../ui/axe";
import {
  belowThresholdCall,
  borrowedCall,
  drawnFrom,
  noForecastCall,
  probableCall,
} from "./fixtures";

/**
 * The Call's reading of its hour (R65·378): feels-like leads, at
 * TYPE.lead, and the air follows in MONO.xs at ink-2. It comes from the
 * request's conditions, which the route passes beside the view.
 */
const FAHRENHEIT: Units = { temp: "f", distance: "mi" };

// 2.2 °C feels like 36°F; 5 °C is 41°F; a millimetre is damp.
const FORECAST = {
  kind: "forecast",
  tempC: 5,
  feelsLikeC: 2.2,
  precipMm: 1,
  windKph: 12,
} as const;

const CREDIT = "Weather data provided by Visual Crossing";

function drawWithReading(
  call: CallResult,
  units: Units = FAHRENHEIT,
): HTMLElement {
  const { view, facts } = drawnFrom(call, units.temp);
  const { container } = render(
    <CallScreen
      view={view}
      facts={facts}
      reading={callReading(FORECAST, units)}
    />,
  );
  return container;
}

function part(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-part="${CSS.escape(name)}"]`,
  );
}

function partOrThrow(name: string): HTMLElement {
  const element = part(name);
  if (element === null) throw new Error(`no ${name}`);
  return element;
}

/**
 * The tags of the heading block's children, in order.
 */
function headingTags(): string[] {
  return [...partOrThrow("heading").children].map((child) => child.tagName);
}

function isBefore(first: Element, second: Element): boolean {
  return (
    (first.compareDocumentPosition(second) &
      Node.DOCUMENT_POSITION_FOLLOWING) !==
    0
  );
}

describe("the Call's reading (R65·378)", () => {
  it("reads feels-like first, then the air, then the weather's credit", () => {
    drawWithReading(probableCall());
    const reading = partOrThrow("reading");
    const [feels, air, credit] = reading.children;

    expect(reading.tagName).toBe("P");
    expect(reading.children).toHaveLength(3);
    expect(drawnText(feels)).toBe("Feels 36° damp");
    expect(saidText(feels)).toBe("Feels like 36 degrees, damp");
    expect(drawnText(air)).toBe("Air 41°");
    expect(saidText(air)).toBe("Air, 41 degrees");
    expect(credit).toBe(within(reading).getByRole("link", { name: CREDIT }));
    expect(credit).toHaveTextContent("Visual Crossing");
  });

  it("sets feels at TYPE.lead and the air in MONO.xs at ink-2, on one baseline", () => {
    drawWithReading(probableCall());
    const reading = partOrThrow("reading");
    const [feels, air] = reading.children;

    expect(reading).toHaveClass(
      "m-0",
      "flex",
      "flex-wrap",
      "items-baseline",
      "gap-x-2",
    );
    expect(feels).toHaveClass("text-lead", "font-bold");
    expect(air).toHaveClass(
      "font-mono",
      "text-mono-xs",
      "uppercase",
      "text-quiet",
    );
  });

  it("closes the heading's block, after the confidence chip", () => {
    drawWithReading(probableCall());

    expect(headingTags()).toStrictEqual(["H1", "SPAN", "P"]);
    expect(partOrThrow("heading").lastElementChild).toBe(
      partOrThrow("reading"),
    );
    expect(drawnText(partOrThrow("heading"))).toBe(
      "Probably wearPROBABLE · 4 RUNS LIKE THISFeels 36° dampAir 41°Visual Crossing",
    );
  });

  it("follows the borrowed field on a borrowed Call", () => {
    drawWithReading(borrowedCall());

    expect(headingTags()).toStrictEqual(["H1", "P", "P"]);
    expect(isBefore(partOrThrow("borrowed"), partOrThrow("reading"))).toBe(
      true,
    );
    expect(partOrThrow("heading").lastElementChild).toBe(
      partOrThrow("reading"),
    );
  });

  it("reads in the runner's unit", () => {
    drawWithReading(probableCall(), { temp: "c", distance: "km" });

    expect(drawnText(partOrThrow("reading"))).toBe(
      "Feels 2° dampAir 5°Visual Crossing",
    );
  });

  it("draws no reading on a Call with no forecast, whatever it is handed", () => {
    drawWithReading(noForecastCall());

    expect(part("reading")).toBeNull();
    expect(screen.queryByRole("link", { name: CREDIT })).toBeNull();
  });

  it("draws no reading below the verdict threshold", () => {
    drawWithReading(belowThresholdCall());

    expect(part("reading")).toBeNull();
  });

  it("draws no reading, and no credit, when the route hands none", () => {
    const { view, facts } = drawnFrom(probableCall());
    render(<CallScreen view={view} facts={facts} />);

    expect(part("reading")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(headingTags()).toStrictEqual(["H1", "SPAN"]);
  });

  it("has nothing axe objects to", async () => {
    const container = drawWithReading(probableCall());

    expect(await violations(container)).toStrictEqual([]);
  });
});
