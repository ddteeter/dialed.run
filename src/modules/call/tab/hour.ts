/**
 * The hour a Call answers for (design 361). A Call is for an hour, never
 * a day (the Call Epic's rule): by default the runner's usual start, the
 * median start of their last 20 counted runs to the quarter hour, on its
 * next occurrence; or the day and time the runner picked in the hour
 * sheet (Round 69, 366.4).
 *
 * Pure: the clock and the runner's zone are arguments. Every time of day
 * is read on the runner's own clock, in their home zone.
 */
import { calendarDay, startAtTimeOfDay, timeOfDay } from "../../../lib/dates";
import type { CallDay, CallTime } from "../screen";

/**
How many of the latest runs the usual start is the median of (the Call Epic).
*/
const USUAL_OF_RUNS = 20;

const QUARTER_MIN = 15;
const DAY_MIN = 1440;
// A literal, not `60 * 60`, as `lib/dates` explains for its own.
const HOUR_S = 3600;

export interface CallHour {
  day: CallDay;
  /**
  The time picked, on the runner's clock: "06:15".
  */
  at: string;
  /**
  The instant that time falls on, in epoch seconds.
  */
  startAt: number;
  /**
  The hour the Call asks for: the start of the hour `startAt` is in.
  */
  hourStart: number;
}

function minutesOf(hhmm: string): number {
  const [hours = 0, minutes = 0] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

function clockOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * A time of day to the nearest quarter hour, "06:07" to "06:00" and
 * "23:53" to "00:00".
 */
function toQuarter(minutes: number): string {
  return clockOf((Math.round(minutes / QUARTER_MIN) * QUARTER_MIN) % DAY_MIN);
}

/**
 * The runner's usual start, from their runs' starts latest first (as the
 * request's history holds them): the median of the last 20 on their
 * clock, to the quarter hour, or none with no runs. With an even count
 * the earlier of the two middle times stands.
 */
export function usualStart(
  starts: readonly number[],
  timeZone: string | undefined,
): string | undefined {
  const minutes = starts
    .slice(0, USUAL_OF_RUNS)
    .map((startedAt) => minutesOf(timeOfDay(startedAt, timeZone)))
    .toSorted((a, b) => a - b);
  const middle = minutes[Math.floor((minutes.length - 1) / 2)];
  return middle === undefined ? undefined : toQuarter(middle);
}

/**
 * The first instant of the runner's next calendar day, to the hour:
 * stepping an hour at a time cannot skip a day, whatever its length
 * (`previousCalendarDay` in `lib/dates` explains why not a fixed 24h).
 */
function tomorrowFrom(now: number, timeZone: string | undefined): number {
  const today = calendarDay(now, timeZone);
  let next = now + HOUR_S;
  while (calendarDay(next, timeZone) === today) next += HOUR_S;
  return next;
}

function startOn(
  day: CallDay,
  at: string,
  now: number,
  timeZone: string | undefined,
): number {
  const anchor = day === "today" ? now : tomorrowFrom(now, timeZone);
  // Twice: `startAtTimeOfDay` moves along one clock, and on the night the
  // clocks change the anchor's offset is not the morning's, so the first
  // step lands an hour out; the second, from there, is on the right one.
  return startAtTimeOfDay(startAtTimeOfDay(anchor, timeZone, at), timeZone, at);
}

function hourOf(day: CallDay, at: string, startAt: number): CallHour {
  return { day, at, startAt, hourStart: startAt - (startAt % HOUR_S) };
}

/**
 * The hour for an ask. "now" is today's quarter hour under way. With no
 * time asked, the usual start, else now. With no day asked, the next time
 * that time comes: today until it has passed, else tomorrow.
 */
export function callHour(
  ask: Readonly<{ day?: CallDay | undefined; at?: CallTime | undefined }>,
  usual: string | undefined,
  now: number,
  timeZone: string | undefined,
): CallHour {
  const picked = ask.at === "now" ? undefined : (ask.at ?? usual);
  if (picked === undefined) {
    const minutes = minutesOf(timeOfDay(now, timeZone));
    const at = clockOf(minutes - (minutes % QUARTER_MIN));
    return hourOf("today", at, startOn("today", at, now, timeZone));
  }
  const today = startOn("today", picked, now, timeZone);
  const day = ask.day ?? (today >= now ? "today" : "tomorrow");
  return hourOf(
    day,
    picked,
    day === "today" ? today : startOn(day, picked, now, timeZone),
  );
}
