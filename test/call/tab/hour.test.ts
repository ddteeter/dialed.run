import { describe, expect, it } from "vitest";

import { callHour, usualStart } from "../../../src/modules/call/tab/hour";

/**
 * The hour a Call answers for (design 361): the runner's usual start on
 * its next occurrence, or the day and time asked, on the runner's clock.
 */

const CHICAGO = "America/Chicago";

/**
2026-01-15 14:00 UTC: 08:00 in Chicago (UTC−6), in epoch seconds.
*/
const NOW = Date.UTC(2026, 0, 15, 14) / 1000;

/**
An instant, in epoch seconds, from a UTC date and time.
*/
function utc(day: number, hours: number, minutes = 0, month = 0): number {
  return Date.UTC(2026, month, day, hours, minutes) / 1000;
}

describe("usualStart", () => {
  it("is none with no runs", () => {
    expect(usualStart([], CHICAGO)).toBeUndefined();
  });

  it("is the median start on the runner's clock, to the nearest quarter hour", () => {
    // 06:07, 06:20 and 06:31 in Chicago: the median is 06:20, nearer
    // 06:15 than 06:30.
    const starts = [utc(14, 12, 7), utc(13, 12, 31), utc(12, 12, 20)];

    expect(usualStart(starts, CHICAGO)).toBe("06:15");
  });

  it("rounds up to the nearer quarter", () => {
    expect(usualStart([utc(14, 12, 23)], CHICAGO)).toBe("06:30");
  });

  it("takes the earlier middle time of an even count", () => {
    expect(usualStart([utc(14, 13), utc(13, 12)], CHICAGO)).toBe("06:00");
  });

  it("reads only the latest 20 runs", () => {
    // Latest first, as the history holds them: ten at 06:00, then ten at
    // 18:00, then one more at 18:00 that is the 21st. Of 20 the earlier
    // middle is 06:00; counted in, the 21st would move it to 18:00.
    const early = Array.from({ length: 10 }, (_, day) => utc(20 - day, 12));
    const late = Array.from({ length: 11 }, (_, day) => utc(9 - day, 0));

    expect(usualStart([...early, ...late], CHICAGO)).toBe("06:00");
  });

  it("wraps a time just before midnight to midnight", () => {
    expect(usualStart([utc(15, 5, 53)], CHICAGO)).toBe("00:00");
  });

  it("reads UTC's clock with no zone", () => {
    expect(usualStart([utc(14, 12)], undefined)).toBe("12:00");
  });
});

describe("callHour", () => {
  it("is the usual start tomorrow once today's has passed", () => {
    expect(callHour({}, "06:15", NOW, CHICAGO)).toStrictEqual({
      day: "tomorrow",
      at: "06:15",
      startAt: utc(16, 12, 15),
      hourStart: utc(16, 12),
    });
  });

  it("is the usual start today while it is still ahead", () => {
    expect(callHour({}, "09:30", NOW, CHICAGO)).toStrictEqual({
      day: "today",
      at: "09:30",
      startAt: utc(15, 15, 30),
      hourStart: utc(15, 15),
    });
  });

  it("is today at a usual start that is now, and tomorrow a minute after", () => {
    expect(callHour({}, "08:15", NOW + 15 * 60, CHICAGO).day).toBe("today");
    expect(callHour({}, "08:15", NOW + 16 * 60, CHICAGO).day).toBe("tomorrow");
  });

  it("is the day asked, even when today's time has passed", () => {
    expect(
      callHour({ day: "today", at: "06:00" }, "09:30", NOW, CHICAGO),
    ).toStrictEqual({
      day: "today",
      at: "06:00",
      startAt: utc(15, 12),
      hourStart: utc(15, 12),
    });
    expect(callHour({ day: "tomorrow" }, "09:30", NOW, CHICAGO)).toMatchObject({
      day: "tomorrow",
      at: "09:30",
      startAt: utc(16, 15, 30),
    });
  });

  it("is the time asked, over the usual start", () => {
    expect(callHour({ at: "17:45" }, "06:15", NOW, CHICAGO)).toMatchObject({
      day: "today",
      at: "17:45",
      startAt: utc(15, 23, 45),
    });
  });

  it("is now's quarter hour, today, when now is asked, whatever day is", () => {
    const sevenPast = NOW + 7 * 60;

    expect(
      callHour({ day: "tomorrow", at: "now" }, "06:15", sevenPast, CHICAGO),
    ).toStrictEqual({
      day: "today",
      at: "08:00",
      startAt: NOW,
      hourStart: NOW,
    });
  });

  it("is now with no time asked and no usual start", () => {
    expect(callHour({}, undefined, NOW + 50 * 60, CHICAGO)).toMatchObject({
      day: "today",
      at: "08:45",
      startAt: NOW + 45 * 60,
    });
  });

  it("finds tomorrow across the night the clocks go forward", () => {
    // 2026-03-07 23:30 CST; the clocks go forward at 02:00 on the 8th, so
    // tomorrow's 06:00 is CDT, UTC−5.
    const lateSaturday = utc(8, 5, 30, 2);

    expect(
      callHour(
        { day: "tomorrow", at: "06:00" },
        undefined,
        lateSaturday,
        CHICAGO,
      ),
    ).toMatchObject({
      startAt: utc(8, 11, 0, 2),
    });
  });

  it("asks for the hour the time falls in, by UTC's hour, in a half-hour zone", () => {
    // 06:15 in Kolkata (UTC+5:30) is 00:45 UTC.
    const hour = callHour(
      { day: "tomorrow", at: "06:15" },
      undefined,
      NOW,
      "Asia/Kolkata",
    );

    expect(hour.startAt).toBe(utc(16, 0, 45));
    expect(hour.hourStart).toBe(utc(16, 0));
  });
});
