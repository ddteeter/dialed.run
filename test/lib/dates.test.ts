import { afterEach, describe, expect, it, vi } from "vitest";

import {
  calendarDay,
  clockLabel,
  dayLabel,
  dayLabelWithYear,
  monthDayLabel,
  monthDayLabelWithYear,
  dayTimeLabel,
  isTimeZone,
  isoCalendarDay,
  longDayLabel,
  longMonthDayLabel,
  monthYearLabel,
  previousCalendarDay,
  proseDayLabel,
  deviceTimeZone,
  homeZoneOf,
  startAtTimeOfDay,
  startOfDayAfter,
  timeOfDay,
  viewerClockDayLabel,
  viewerClockLabel,
  viewerDayTimeLabel,
  spanLabel,
  spanSaid,
  runDayOf,
  runZoneOf,
} from "../../src/lib/dates";

/**
 * The bug these two exist to prevent is a hydration mismatch, which no
 * unit test can stage — it needs two runtimes. What a unit test *can* pin
 * is the property that makes the mismatch impossible: the output depends
 * on the epoch and on nothing else. So every case below asserts an exact
 * string, because "exact" is the whole claim. A formatter that consulted
 * the ambient zone would pass a `toContain` and fail here.
 */

// 2026-09-21T23:30:00Z — half an hour before UTC midnight, which is the
// shape that broke: a viewer at a negative offset is still on the 21st,
// a viewer at a positive one is already on the 22nd, and the runtime's
// answer is the one thing these functions must not ask for.
const LATE_ON_THE_21ST = Math.floor(Date.UTC(2026, 8, 21, 23, 30) / 1000);
const EARLY_ON_THE_22ND = Math.floor(Date.UTC(2026, 8, 22, 0, 30) / 1000);

describe("dayLabel", () => {
  it("formats a mono label's shape — weekday, short month, day", () => {
    // US order, month before day (round 26, item 9), and no comma: the
    // mono step sets it as "MON SEP 21".
    expect(dayLabel(LATE_ON_THE_21ST, "UTC")).toBe("Mon Sep 21");
  });

  it("keeps the month to three letters, September included", () => {
    // en-GB's short September is "Sept"; the boards draw "SEP".
    expect(dayLabel(LATE_ON_THE_21ST, "UTC")).not.toContain("Sept");
  });
});

describe("monthDayLabel", () => {
  it("drops the weekday, in the runner's zone when given one", () => {
    expect(monthDayLabel(LATE_ON_THE_21ST, "UTC")).toBe("Sep 21");
    expect(monthDayLabel(LATE_ON_THE_21ST, "Asia/Tokyo")).toBe("Sep 22");
  });
});

describe("dayLabelWithYear and monthDayLabelWithYear (Round 74 #442)", () => {
  // 03:00 UTC on Jan 1, 2027: the new year in UTC, still 2026 in Chicago.
  const NEW_YEAR_UTC = Math.floor(Date.UTC(2027, 0, 1, 3) / 1000);

  it("leaves the year out of a day in this one", () => {
    expect(dayLabelWithYear(LATE_ON_THE_21ST, "UTC", EARLY_ON_THE_22ND)).toBe(
      "Mon Sep 21",
    );
    expect(
      monthDayLabelWithYear(LATE_ON_THE_21ST, "UTC", EARLY_ON_THE_22ND),
    ).toBe("Sep 21");
  });

  it("adds it from Jan 1, not after twelve months, by the zone's calendar", () => {
    expect(dayLabelWithYear(LATE_ON_THE_21ST, "UTC", NEW_YEAR_UTC)).toBe(
      "Mon Sep 21, 2026",
    );
    expect(monthDayLabelWithYear(LATE_ON_THE_21ST, "UTC", NEW_YEAR_UTC)).toBe(
      "Sep 21, 2026",
    );
    expect(
      dayLabelWithYear(LATE_ON_THE_21ST, "America/Chicago", NEW_YEAR_UTC),
    ).toBe("Mon Sep 21");
    expect(
      monthDayLabelWithYear(LATE_ON_THE_21ST, "America/Chicago", NEW_YEAR_UTC),
    ).toBe("Sep 21");
  });

  it("reads the day's own year in the zone as well", () => {
    // The same instant is Dec 31 in Chicago and Jan 1 in UTC.
    const inJune = Math.floor(Date.UTC(2027, 5, 1) / 1000);
    expect(monthDayLabelWithYear(NEW_YEAR_UTC, "America/Chicago", inJune)).toBe(
      "Dec 31, 2026",
    );
    expect(monthDayLabelWithYear(NEW_YEAR_UTC, "UTC", inJune)).toBe("Jan 1");
  });

  it("adds it to a day in a year to come", () => {
    expect(dayLabelWithYear(NEW_YEAR_UTC, "UTC", LATE_ON_THE_21ST)).toBe(
      "Fri Jan 1, 2027",
    );
  });
});

describe("proseDayLabel", () => {
  it("writes the day as a sentence says it — with the comma", () => {
    expect(proseDayLabel(LATE_ON_THE_21ST, "UTC")).toBe("Mon, Sep 21");
    expect(proseDayLabel(0, "UTC")).toBe("Thu, Jan 1");
  });

  it("dates the day in the run's own zone, like dayLabel", () => {
    const afterUtcMidnight = Math.floor(Date.UTC(2026, 8, 22, 3, 30) / 1000);
    expect(proseDayLabel(afterUtcMidnight, "America/Chicago")).toBe(
      "Mon, Sep 21",
    );
    expect(proseDayLabel(afterUtcMidnight, "UTC")).toBe("Tue, Sep 22");
  });

  it("reads the epoch in UTC, whatever the runtime's zone is", () => {
    // Half an hour later is the next UTC day. Both assertions together
    // are what pin the zone: one of them moves if `timeZone` is dropped
    // and the test host is not on UTC.
    expect(dayTimeLabel(LATE_ON_THE_21ST, "UTC")).toBe("Mon Sep 21, 23:30");
    expect(dayLabel(EARLY_ON_THE_22ND, "UTC")).toBe("Tue Sep 22");
  });

  it("takes seconds, not milliseconds", () => {
    // Every `*_at` column stores seconds. Passing milliseconds is the
    // mistake this signature exists to make impossible to forget, and it
    // lands about 55,000 years out rather than failing loudly.
    expect(dayLabel(0, "UTC")).toBe("Thu Jan 1");
    expect(dayLabel(86_400, "UTC")).toBe("Fri Jan 2");
  });

  it("is stable across calls, so a shared formatter is safe to reuse", () => {
    // The `Intl.DateTimeFormat` instances are module scope — constructed
    // once and used per row. That is only sound if they carry no state.
    expect(dayLabel(LATE_ON_THE_21ST, "UTC")).toBe(
      dayLabel(LATE_ON_THE_21ST, "UTC"),
    );
  });
});

describe("dayTimeLabel", () => {
  it("adds a zero-padded 24-hour time to the day", () => {
    // Two notifications on the same day are indistinguishable without
    // it, and a list sorted by time would look unsorted.
    expect(dayTimeLabel(EARLY_ON_THE_22ND, "UTC")).toBe("Tue Sep 22, 00:30");
  });

  it("pads both halves, so the column does not ragged-edge", () => {
    const nineOhFive = Math.floor(Date.UTC(2026, 8, 2, 9, 5) / 1000);
    expect(dayTimeLabel(nineOhFive, "UTC")).toBe("Wed Sep 2, 09:05");
  });

  it("renders midnight as 00:00, never 24:00", () => {
    // `hour12: false` permits the h24 cycle, where midnight is "24:00" and
    // belongs to the day before. Current ICU does not do that, so this
    // guards the engine rather than the code — which is why it is pinned
    // rather than left to be noticed.
    const midnight = Math.floor(Date.UTC(2026, 8, 22, 0, 0) / 1000);
    expect(dayTimeLabel(midnight, "UTC")).toBe("Tue Sep 22, 00:00");
  });

  it("carries the same day as dayLabel for the same epoch", () => {
    // The two formatters are separate `Intl` instances with separate
    // option bags, so nothing but a test stops them drifting apart — and
    // a notification dated differently from the entry it points at is
    // exactly the kind of quiet wrongness this file is about.
    expect(dayTimeLabel(LATE_ON_THE_21ST, "UTC")).toContain(
      dayLabel(LATE_ON_THE_21ST, "UTC"),
    );
  });
});

// 2026-09-22T03:30:00Z — the Tuesday in UTC, and still Monday evening in
// Chicago (UTC−5 in September). The shape of the bug R-96 is about: a
// late-evening run at a negative offset read as the next day.
const AFTER_UTC_MIDNIGHT = Math.floor(Date.UTC(2026, 8, 22, 3, 30) / 1000);

describe("the run's own zone (R-96)", () => {
  it("dates a run where it happened, not where UTC is", () => {
    expect(dayLabel(AFTER_UTC_MIDNIGHT, "UTC")).toBe("Tue Sep 22");
    expect(dayLabel(AFTER_UTC_MIDNIGHT, "America/Chicago")).toBe("Mon Sep 21");
    // East of UTC too, so the zone is not merely "subtract five hours".
    expect(dayLabel(AFTER_UTC_MIDNIGHT, "Asia/Tokyo")).toBe("Tue Sep 22");
  });

  it("carries the zone into the time of day as well", () => {
    expect(dayTimeLabel(AFTER_UTC_MIDNIGHT, "America/Chicago")).toBe(
      "Mon Sep 21, 22:30",
    );
    expect(dayTimeLabel(AFTER_UTC_MIDNIGHT, "Asia/Tokyo")).toBe(
      "Tue Sep 22, 12:30",
    );
  });

  it("falls back to UTC for a zone Intl would throw on, rather than failing the render", () => {
    // The zone is stored from a third party. An invalid one must not
    // become a RangeError on every screen that shows the run.
    expect(dayLabel(AFTER_UTC_MIDNIGHT, "Mars/Olympus_Mons")).toBe(
      "Tue Sep 22",
    );
    expect(dayTimeLabel(AFTER_UTC_MIDNIGHT, "")).toBe("Tue Sep 22, 03:30");
  });
});

describe("runZoneOf (#925)", () => {
  it("reads a run where it was observed, whatever its runner's zone", () => {
    expect(runZoneOf("Asia/Tokyo", "America/Chicago")).toBe("Asia/Tokyo");
  });

  it("falls back to its runner's saved place when nothing was observed", () => {
    expect(runZoneOf(undefined, "America/Chicago")).toBe("America/Chicago");
  });

  it("skips a zone Intl does not accept, on either side", () => {
    expect(runZoneOf("Not/AZone", "America/Chicago")).toBe("America/Chicago");
    expect(runZoneOf(undefined, "Not/AZone")).toBeUndefined();
  });

  it("is none, which reads as UTC, when neither is known", () => {
    expect(runZoneOf(undefined, undefined)).toBeUndefined();
  });
});

describe("runDayOf (R-96)", () => {
  // 02:00 UTC on Saturday 29 August 2026: still Friday in Chicago, already
  // Saturday in Tokyo and in UTC, so each zone reads its own day.
  const lateFriday = Date.UTC(2026, 7, 29, 2) / 1000;

  it("reads the day where the run was observed, whatever its runner's zone", () => {
    const day = runDayOf(lateFriday, "America/Chicago", "Asia/Tokyo");
    expect(day).toBe(dayLabel(lateFriday, "America/Chicago"));
    expect(day).not.toBe(dayLabel(lateFriday, "Asia/Tokyo"));
  });

  it("falls back to its runner's saved place, and then to UTC", () => {
    expect(runDayOf(lateFriday, undefined, "America/Chicago")).toBe(
      dayLabel(lateFriday, "America/Chicago"),
    );
    expect(runDayOf(lateFriday, undefined, undefined)).toBe(
      dayLabel(lateFriday, "UTC"),
    );
    expect(dayLabel(lateFriday, "UTC")).not.toBe(
      dayLabel(lateFriday, "America/Chicago"),
    );
  });

  it("spells the day in the format it is given", () => {
    const prose = runDayOf(
      lateFriday,
      "America/Chicago",
      undefined,
      proseDayLabel,
    );
    expect(prose).toBe(proseDayLabel(lateFriday, "America/Chicago"));
    expect(prose).not.toBe(dayLabel(lateFriday, "America/Chicago"));
  });
});

describe("isTimeZone", () => {
  it("accepts IANA zones and UTC", () => {
    expect(isTimeZone("America/Chicago")).toBe(true);
    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
  });

  it("rejects what Intl would throw on, and anything not a string", () => {
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isTimeZone("")).toBe(false);
    expect(isTimeZone(undefined)).toBe(false);
    expect(isTimeZone(-5)).toBe(false);
  });
});

describe("clockLabel", () => {
  it("draws the board's twelve-hour clock, in capitals", () => {
    // The minutes keep their leading zero where the hour does not, and
    // half past midnight is twelve, not zero.
    expect(clockLabel(LATE_ON_THE_21ST, "UTC")).toBe("11:30 PM");
    expect(clockLabel(EARLY_ON_THE_22ND, "UTC")).toBe("12:30 AM");
    const sixOhFour = Math.floor(Date.UTC(2026, 7, 29, 6, 4) / 1000);
    expect(clockLabel(sixOhFour, "UTC")).toBe("6:04 AM");
  });

  it("reads the time where the run happened", () => {
    // Chicago is five hours behind UTC in September.
    expect(clockLabel(LATE_ON_THE_21ST, "America/Chicago")).toBe("6:30 PM");
  });

  it("falls back to UTC for a zone Intl will not take", () => {
    expect(clockLabel(LATE_ON_THE_21ST, "Not/AZone")).toBe("11:30 PM");
  });
});

describe("timeOfDay", () => {
  it("writes the clock as a time input does, padded and 24-hour", () => {
    expect(timeOfDay(LATE_ON_THE_21ST, "UTC")).toBe("23:30");
    expect(timeOfDay(EARLY_ON_THE_22ND, "UTC")).toBe("00:30");
    expect(timeOfDay(LATE_ON_THE_21ST, "America/Chicago")).toBe("18:30");
  });
});

describe("startAtTimeOfDay", () => {
  it("is the start that reads the picked time on the run's own clock", () => {
    // 18:30 in Chicago, moved to 06:04 the same day: back 12h 26m.
    expect(startAtTimeOfDay(LATE_ON_THE_21ST, "America/Chicago", "06:04")).toBe(
      LATE_ON_THE_21ST - (12 * 60 + 26) * 60,
    );
    // And forward, read in UTC when the run has no zone.
    expect(startAtTimeOfDay(EARLY_ON_THE_22ND, undefined, "01:45")).toBe(
      EARLY_ON_THE_22ND + 75 * 60,
    );
  });

  it("leaves a run at the time it already has", () => {
    expect(startAtTimeOfDay(LATE_ON_THE_21ST, undefined, "23:30")).toBe(
      LATE_ON_THE_21ST,
    );
  });

  it("gives the same start however often it is asked — a retry is not a second move", () => {
    const once = startAtTimeOfDay(LATE_ON_THE_21ST, "America/Chicago", "07:00");
    expect(startAtTimeOfDay(once, "America/Chicago", "07:00")).toBe(once);
  });

  describe("on a day the clocks change (#2283)", () => {
    // New York, 2026-03-08: 02:00 EST becomes 03:00 EDT.
    const zone = "America/New_York";
    const HALF_ONE_EST = Date.UTC(2026, 2, 8, 6, 30) / 1000;
    const NOON_EDT = Date.UTC(2026, 2, 8, 16, 0) / 1000;
    const SEVEN_EDT = Date.UTC(2026, 2, 8, 11, 0) / 1000;
    const HALF_THREE_EDT = Date.UTC(2026, 2, 8, 7, 30) / 1000;

    it("reads the picked time across the change, from either side of it", () => {
      expect(timeOfDay(HALF_ONE_EST, zone)).toBe("01:30");
      expect(startAtTimeOfDay(HALF_ONE_EST, zone, "07:00")).toBe(SEVEN_EDT);
      expect(timeOfDay(SEVEN_EDT, zone)).toBe("07:00");
      expect(startAtTimeOfDay(NOON_EDT, zone, "01:30")).toBe(HALF_ONE_EST);
    });

    it("puts a time the clocks skip where a clock set to it would read, from either side", () => {
      expect(startAtTimeOfDay(HALF_ONE_EST, zone, "02:30")).toBe(
        HALF_THREE_EDT,
      );
      expect(startAtTimeOfDay(NOON_EDT, zone, "02:30")).toBe(HALF_THREE_EDT);
      expect(timeOfDay(HALF_THREE_EDT, zone)).toBe("03:30");
    });

    it("keeps the day for a time further off than the short day is long, either way (#2283)", () => {
      const quarterPastMidnight = Date.UTC(2026, 2, 8, 5, 15) / 1000;
      const halfPastEleven = Date.UTC(2026, 2, 9, 3, 30) / 1000;
      expect(timeOfDay(quarterPastMidnight, zone)).toBe("00:15");
      expect(timeOfDay(halfPastEleven, zone)).toBe("23:30");

      expect(startAtTimeOfDay(halfPastEleven, zone, "00:15")).toBe(
        quarterPastMidnight,
      );
      expect(startAtTimeOfDay(quarterPastMidnight, zone, "23:30")).toBe(
        halfPastEleven,
      );
    });

    it("gives a skipped time the same start however often it is asked", () => {
      expect(startAtTimeOfDay(HALF_THREE_EDT, zone, "02:30")).toBe(
        HALF_THREE_EDT,
      );
    });
  });
});

/**
The zone this device's clock is made to read in, for one test.
*/
function deviceReads(timeZone: string): void {
  const resolved = new Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...resolved,
    timeZone,
  });
}

describe("deviceTimeZone", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is the zone this device's clock reads in", () => {
    deviceReads("America/Chicago");
    expect(deviceTimeZone()).toBe("America/Chicago");
  });

  it("is none when the device names a zone Intl would not take back", () => {
    deviceReads("Nowhere/Special");
    expect(deviceTimeZone()).toBeUndefined();
  });
});

describe("calendarDay", () => {
  it("keys the day an instant falls on, in the zone asked", () => {
    const lateChicago = Math.floor(Date.UTC(2026, 8, 22, 3, 30) / 1000);
    expect(calendarDay(lateChicago, "UTC")).toBe("22 Sept 2026");
    expect(calendarDay(lateChicago, "America/Chicago")).toBe("21 Sept 2026");
  });
});

describe("isoCalendarDay (R55·183's carried day)", () => {
  it("writes the day in the zone asked, as a date field does", () => {
    const lateChicago = Math.floor(Date.UTC(2026, 10, 13, 3, 30) / 1000);
    expect(isoCalendarDay(lateChicago, "UTC")).toBe("2026-11-13");
    expect(isoCalendarDay(lateChicago, "America/Chicago")).toBe("2026-11-12");
  });

  it("pads a one-digit month and day to two", () => {
    const march = Math.floor(Date.UTC(2026, 2, 5, 12) / 1000);
    expect(isoCalendarDay(march, "Europe/London")).toBe("2026-03-05");
  });
});

describe("longDayLabel (the Desk's Today heading, STR-13)", () => {
  it("spells the weekday out, then month and day, in US order", () => {
    expect(longDayLabel(LATE_ON_THE_21ST, "UTC")).toBe("Monday, Sep 21");
  });

  it("reads the day in the zone it is given", () => {
    expect(longDayLabel(LATE_ON_THE_21ST, "Pacific/Auckland")).toBe(
      "Tuesday, Sep 22",
    );
  });
});

describe("longMonthDayLabel (the removal receipt's deadline)", () => {
  it("spells the month out, then the day, with no weekday", () => {
    expect(longMonthDayLabel(LATE_ON_THE_21ST, "UTC")).toBe("September 21");
  });

  it("reads the day in the zone it is given", () => {
    expect(longMonthDayLabel(LATE_ON_THE_21ST, "Pacific/Auckland")).toBe(
      "September 22",
    );
  });
});

describe("monthYearLabel (the closet rail, round 28 #13; STR-13)", () => {
  it("is the three-letter month and the year, with no day", () => {
    expect(monthYearLabel(LATE_ON_THE_21ST, "UTC")).toBe("Sep 2026");
  });

  it("turns the year in the zone it is given", () => {
    const lastOf2025 = Math.floor(Date.UTC(2025, 11, 31, 23, 30) / 1000);
    expect(monthYearLabel(lastOf2025, "UTC")).toBe("Dec 2025");
    expect(monthYearLabel(lastOf2025, "Pacific/Auckland")).toBe("Jan 2026");
  });
});

describe("previousCalendarDay (the runner's yesterday, design 140)", () => {
  const NEW_YORK = "America/New_York";

  it("is the day before, in the zone it is given", () => {
    expect(previousCalendarDay(LATE_ON_THE_21ST, "UTC")).toBe("20 Sept 2026");
    expect(previousCalendarDay(LATE_ON_THE_21ST, "Pacific/Auckland")).toBe(
      "21 Sept 2026",
    );
  });

  it("is still yesterday at midnight exactly", () => {
    const midnight = Math.floor(Date.UTC(2026, 8, 22) / 1000);
    expect(previousCalendarDay(midnight, "UTC")).toBe("21 Sept 2026");
  });

  it("is yesterday in the first hour after a 23-hour day", () => {
    // New York sprang forward on Sun 8 Mar 2026, a 23-hour day. 00:30 on
    // the 9th (04:30 UTC) less 24 hours is 23:30 on the 7th.
    const afterSpring = Math.floor(Date.UTC(2026, 2, 9, 4, 30) / 1000);
    expect(calendarDay(afterSpring, NEW_YORK)).toBe("9 Mar 2026");
    expect(previousCalendarDay(afterSpring, NEW_YORK)).toBe("8 Mar 2026");
  });

  it("is yesterday late on a 25-hour day", () => {
    // New York fell back on Sun 1 Nov 2026, a 25-hour day. 23:30 that day
    // (04:30 UTC on the 2nd) less 24 hours is still the 1st.
    const lateOnFall = Math.floor(Date.UTC(2026, 10, 2, 4, 30) / 1000);
    expect(calendarDay(lateOnFall, NEW_YORK)).toBe("1 Nov 2026");
    expect(previousCalendarDay(lateOnFall, NEW_YORK)).toBe("31 Oct 2026");
  });
});

describe("the viewer's clock, for times that are not a run's (R-96 (3))", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads a notification on the home zone, unmarked", () => {
    expect(
      viewerDayTimeLabel(LATE_ON_THE_21ST, { homeZone: "America/Chicago" }),
    ).toBe("Mon Sep 21, 18:30");
  });

  it("marks a notification UTC while the home zone is owed", () => {
    // UTC midnight has passed: the 22nd, and said so.
    expect(viewerDayTimeLabel(EARLY_ON_THE_22ND, { homeZone: undefined })).toBe(
      "Tue Sep 22, 00:30 UTC",
    );
  });

  it("marks a home zone that really is UTC, which is true", () => {
    expect(viewerDayTimeLabel(EARLY_ON_THE_22ND, { homeZone: "UTC" })).toBe(
      "Tue Sep 22, 00:30 UTC",
    );
  });

  it("reads a signed-in rate limit on the home zone, never the device's", () => {
    deviceReads("Asia/Tokyo");
    expect(
      viewerClockLabel(LATE_ON_THE_21ST, { homeZone: "America/Chicago" }),
    ).toBe("6:30 PM");
    expect(viewerClockLabel(LATE_ON_THE_21ST, { homeZone: undefined })).toBe(
      "11:30 PM UTC",
    );
  });

  it("reads a signed-out rate limit on the device's clock (Au4, Au5)", () => {
    deviceReads("America/Chicago");
    expect(viewerClockLabel(LATE_ON_THE_21ST, undefined)).toBe("6:30 PM");
  });

  it("marks a signed-out clock UTC when the device resolves to UTC, as the server does", () => {
    deviceReads("UTC");
    expect(viewerClockLabel(LATE_ON_THE_21ST, undefined)).toBe("11:30 PM UTC");
  });

  it("marks a signed-out clock UTC when the device names no usable zone", () => {
    deviceReads("Nowhere/Special");
    expect(viewerClockLabel(LATE_ON_THE_21ST, undefined)).toBe("11:30 PM UTC");
  });
});

describe("homeZoneOf", () => {
  it("keeps a stored zone Intl accepts", () => {
    expect(homeZoneOf("Europe/Berlin")).toStrictEqual({
      homeZone: "Europe/Berlin",
    });
  });

  it("is owed for a missing zone, and a zone Intl refuses", () => {
    expect(homeZoneOf(undefined)).toStrictEqual({ homeZone: undefined });
    expect(homeZoneOf("Not/AZone")).toStrictEqual({ homeZone: undefined });
  });
});

describe("spanLabel", () => {
  it.each([
    [-5, "0m"],
    [59, "0m"],
    [60, "1m"],
    [3600 - 1, "59m"],
    [3600, "1h"],
    [86_400 - 1, "23h"],
    [86_400, "1d"],
    [3 * 86_400 + 3600, "3d"],
  ])("says %d seconds as %s", (seconds, said) => {
    expect(spanLabel(seconds)).toBe(said);
  });
});

describe("spanSaid (#1124)", () => {
  it.each([
    [-5, "0 minutes"],
    [59, "0 minutes"],
    [60, "1 minute"],
    [120, "2 minutes"],
    [3600 - 1, "59 minutes"],
    [3600, "1 hour"],
    [2 * 3600, "2 hours"],
    [86_400 - 1, "23 hours"],
    [86_400, "1 day"],
    [3 * 86_400 + 3600, "3 days"],
  ])("says %d seconds as %s", (seconds, said) => {
    expect(spanSaid(seconds)).toBe(said);
  });
});

describe("viewerClockDayLabel", () => {
  // Chicago, 2026-12-01 (CST, UTC-6).
  const CHICAGO = { homeZone: "America/Chicago" };
  const EIGHT_AM = Date.UTC(2026, 11, 1, 14) / 1000;
  const EIGHT_PM = Date.UTC(2026, 11, 2, 2) / 1000;
  const HOUR = 60 * 60;

  it.each([
    ["later today", EIGHT_AM, EIGHT_PM, "8:00 PM"],
    ["a day later", EIGHT_PM, EIGHT_PM + 24 * HOUR, "8:00 PM tomorrow"],
    ["ten minutes on", EIGHT_PM, EIGHT_PM + 600, "8:10 PM"],
    // 11:30 PM CST is already the 2nd in UTC: the day is the viewer's.
    [
      "past midnight",
      EIGHT_PM + 3.5 * HOUR,
      EIGHT_PM + 4.5 * HOUR,
      "12:30 AM tomorrow",
    ],
  ])(
    "reads a window ending %s on the viewer's clock",
    (_, now, until, label) => {
      expect(viewerClockDayLabel(until, CHICAGO, now)).toBe(label);
    },
  );

  it("marks a UTC clock before tomorrow", () => {
    const viewer = { homeZone: undefined };
    expect(viewerClockDayLabel(EIGHT_PM + 24 * HOUR, viewer, EIGHT_PM)).toBe(
      "2:00 AM UTC tomorrow",
    );
    expect(viewerClockDayLabel(EIGHT_PM + HOUR, viewer, EIGHT_PM)).toBe(
      "3:00 AM UTC",
    );
  });
});

function at(iso: string): number {
  return Date.parse(iso) / 1000;
}

describe("startOfDayAfter (design 346: a token's chosen expiry)", () => {
  it("is the next midnight in UTC, with no zone or with UTC", () => {
    expect(startOfDayAfter("2026-12-31", undefined)).toBe(
      at("2027-01-01T00:00:00Z"),
    );
    expect(startOfDayAfter("2026-01-31", "UTC")).toBe(
      at("2026-02-01T00:00:00Z"),
    );
  });

  it("is the next midnight on the zone's own clock, either side of UTC", () => {
    expect(startOfDayAfter("2026-12-08", "America/Chicago")).toBe(
      at("2026-12-09T06:00:00Z"),
    );
    // The two ends of the offsets, and one on a quarter hour.
    expect(startOfDayAfter("2026-12-08", "Pacific/Kiritimati")).toBe(
      at("2026-12-08T10:00:00Z"),
    );
    expect(startOfDayAfter("2026-12-08", "Pacific/Pago_Pago")).toBe(
      at("2026-12-09T11:00:00Z"),
    );
    expect(startOfDayAfter("2026-12-08", "Asia/Kathmandu")).toBe(
      at("2026-12-08T18:15:00Z"),
    );
  });

  it("follows the clock the day ends on, across a change", () => {
    // Chicago goes forward at 2 AM on Mar 8: the day before ends on CST.
    expect(startOfDayAfter("2026-03-07", "America/Chicago")).toBe(
      at("2026-03-08T06:00:00Z"),
    );
    // Santiago goes forward at midnight on Sep 6, which has no 00:00: the
    // day starts at 01:00, 23:59 on the 5th plus a minute.
    expect(startOfDayAfter("2026-09-05", "America/Santiago")).toBe(
      at("2026-09-06T04:00:00Z"),
    );
  });
});
