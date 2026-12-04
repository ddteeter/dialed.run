import { describe, expect, it } from "vitest";

import type { CallConditions } from "../../../src/modules/call/contract";
import { callReading } from "../../../src/modules/call/evidence";

function forecast(
  over: Partial<Extract<CallConditions, { kind: "forecast" }>> = {},
): CallConditions {
  return {
    kind: "forecast",
    tempC: 5,
    feelsLikeC: 2.2,
    precipMm: 1,
    windKph: 12,
    ...over,
  };
}

describe("callReading", () => {
  it("reads feels-like first, with its precip class, then the air (R65·378)", () => {
    expect(callReading(forecast(), { temp: "f", distance: "mi" })).toEqual({
      feels: { shown: "Feels 36° damp", said: "Feels like 36 degrees, damp" },
      air: { shown: "Air 41°", said: "Air, 41 degrees" },
    });
  });

  it("reads in the runner's unit", () => {
    expect(callReading(forecast(), { temp: "c", distance: "km" })).toEqual({
      feels: { shown: "Feels 2° damp", said: "Feels like 2 degrees, damp" },
      air: { shown: "Air 5°", said: "Air, 5 degrees" },
    });
  });

  it("names the forecast's own precip class and temperatures", () => {
    const reading = callReading(
      forecast({ tempC: -3, feelsLikeC: -8, precipMm: 0 }),
      { temp: "c", distance: "km" },
    );
    expect(reading?.feels.shown).toBe("Feels −8° dry");
    expect(reading?.air.shown).toBe("Air −3°");
    expect(reading?.air.said).toBe("Air, minus 3 degrees");
    expect(
      callReading(forecast({ precipMm: 4 }), { temp: "f", distance: "mi" })
        ?.feels.shown,
    ).toBe("Feels 36° rain");
  });

  it("reads nothing with no forecast", () => {
    expect(
      callReading({ kind: "none" }, { temp: "f", distance: "mi" }),
    ).toBeUndefined();
  });
});
