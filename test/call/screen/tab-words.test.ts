import { describe, expect, it } from "vitest";

import { differenceForms } from "../../../src/lib/contracts/measures";
import {
  clockWords,
  effortLineWords,
  pillWords,
  runnersWords,
  whenWords,
} from "../../../src/modules/call/screen/words";

/**
 * The Call tab's words (Round 69): the hour on the runner's clock, the
 * day pill and the hour line, 366.2's effort line in the runner's unit,
 * and B2's runners line.
 */
describe("clockWords", () => {
  it.each([
    ["00:00", "12:00 AM"],
    ["00:15", "12:15 AM"],
    ["06:15", "6:15 AM"],
    ["11:45", "11:45 AM"],
    ["12:00", "12:00 PM"],
    ["13:30", "1:30 PM"],
    ["23:45", "11:45 PM"],
  ])("draws %s as %s", (at, clock) => {
    expect(clockWords(at, false)).toBe(clock);
  });

  it("marks a UTC clock", () => {
    expect(clockWords("06:15", true)).toBe("6:15 AM UTC");
  });
});

describe("the pill and the hour line", () => {
  it("draw the day and the time with a mark, and say them with a comma", () => {
    expect(pillWords("tomorrow", "06:15", false)).toStrictEqual({
      shown: "Tomorrow · 6:15 AM",
      said: "Tomorrow, 6:15 AM",
    });
    expect(pillWords("today", "18:00", true)).toStrictEqual({
      shown: "Today · 6:00 PM UTC",
      said: "Today, 6:00 PM UTC",
    });
  });

  it("add the effort to the hour line, said in lower case", () => {
    expect(whenWords("tomorrow", "06:15", false, "workout")).toStrictEqual({
      shown: "Tomorrow · 6:15 AM · Workout",
      said: "Tomorrow, 6:15 AM, workout",
    });
  });
});

describe("effortLineWords", () => {
  it("reads the workout's step in Fahrenheit as 9 degrees", () => {
    expect(effortLineWords("f")).toStrictEqual({
      shown: "Dress lighter for harder runs: a workout feels about 9° warmer.",
      said: "Dress lighter for harder runs: a workout feels about 9 degrees warmer.",
    });
  });

  it("reads it in Celsius as 5 degrees", () => {
    expect(effortLineWords("c")).toStrictEqual({
      shown: "Dress lighter for harder runs: a workout feels about 5° warmer.",
      said: "Dress lighter for harder runs: a workout feels about 5 degrees warmer.",
    });
  });
});

describe("differenceForms", () => {
  it("scales a difference without the 32, and rounds to whole degrees", () => {
    expect(differenceForms(5, "f")).toStrictEqual({
      shown: "9°",
      said: "9 degrees",
    });
    expect(differenceForms(2, "f")).toStrictEqual({
      shown: "4°",
      said: "4 degrees",
    });
    expect(differenceForms(2.4, "c")).toStrictEqual({
      shown: "2°",
      said: "2 degrees",
    });
    expect(differenceForms(1, "c").said).toBe("1 degree");
  });
});

describe("runnersWords", () => {
  it("names the dialed count and the first window", () => {
    expect(
      runnersWords({ runners: 7, dialed: 4, windowDays: 3 }),
    ).toStrictEqual({
      shown: "4 of 7 dialed · Last 3 days",
      said: "4 of 7 dialed, last 3 days",
    });
  });

  it("names the window it widened to", () => {
    expect(
      runnersWords({ runners: 12, dialed: 0, windowDays: 14 }),
    ).toStrictEqual({
      shown: "0 of 12 dialed · Last 2 weeks",
      said: "0 of 12 dialed, last 2 weeks",
    });
  });
});
